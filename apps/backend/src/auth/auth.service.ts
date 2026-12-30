import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import type { AuthMembershipView, AuthSessionResponse, SessionView } from '@remove/shared-types';
import { AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import type { AuthContext } from './interfaces/auth-context.interface.js';
import { checkPasswordPolicy, PasswordService } from './services/password.service.js';
import { describeDevice, type RequestMeta } from './services/request-meta.js';
import { isUsableMembership, SessionService, type IssuedTokens } from './services/session.service.js';
import { LiveBus } from '../live-analysis/live-bus.js';

/** 시연용 약관·개인정보 안내 문서 버전(실제 의료기관 동의서 아님) */
export const DEMO_POLICY_VERSION = 'demo-2026-12';

const membershipSelect = {
  id: true,
  organizationId: true,
  role: true,
  status: true,
  createdAt: true,
  organization: { select: { name: true, isActive: true, deletedAt: true } },
  patient: { select: { id: true, deletedAt: true } },
  therapist: { select: { id: true, deletedAt: true } },
} satisfies Prisma.MembershipSelect;

type MembershipRow = Prisma.MembershipGetPayload<{ select: typeof membershipSelect }>;

function toMembershipView(m: MembershipRow): AuthMembershipView {
  return {
    id: m.id,
    organizationId: m.organizationId,
    organizationName: m.organization.name,
    role: m.role,
    status: m.status,
    patientId: m.role === 'PATIENT' ? (m.patient?.id ?? null) : null,
    therapistId: m.role === 'THERAPIST' ? (m.therapist?.id ?? null) : null,
  };
}

export const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
    private readonly config: AppConfigService,
    /** STEP 13: 세션 폐기 시 실시간 Socket 재검증 신호(없으면 주기 재검증만) */
    @Optional() private readonly liveBus?: LiveBus,
  ) {}

  /**
   * 공개 회원가입: 서버가 지정한 공개 가입 기관(PUBLIC_SIGNUP_ORGANIZATION_SLUG)에 PATIENT로만 가입한다.
   * User + Membership + Patient + 감사 로그를 한 트랜잭션으로 만든다. 기관이 지정되지 않았으면 가입 비활성화.
   */
  async register(dto: RegisterDto, meta: RequestMeta) {
    const slug = this.config.publicSignupOrganizationSlug;
    const org = slug ? await this.prisma.organization.findFirst({ where: { slug, isActive: true, deletedAt: null }, select: { id: true } }) : null;
    if (!org) throw AuthErrors.registrationDisabled();
    if (!checkPasswordPolicy(dto.password).ok) {
      throw new AppException('VALIDATION_ERROR', '요청 값이 올바르지 않습니다.', HttpStatus.BAD_REQUEST, [{ field: 'password', reason: 'passwordPolicy' }]);
    }
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const u = await tx.user.create({ data: { email: dto.email, displayName: dto.name, passwordHash, status: 'ACTIVE', passwordChangedAt: new Date() } });
        const m = await tx.membership.create({ data: { organizationId: org.id, userId: u.id, role: 'PATIENT', status: 'ACTIVE', joinedAt: new Date() } });
        await tx.patient.create({
          data: { organizationId: org.id, membershipId: m.id, patientCode: `P-${randomBytes(5).toString('hex').toUpperCase()}`, displayName: dto.name },
        });
        await this.audit.write(tx, {
          action: 'USER_REGISTERED',
          actorUserId: u.id,
          organizationId: org.id,
          resourceType: 'User',
          resourceId: u.id,
          requestId: meta.requestId,
          metadata: { role: 'PATIENT', termsVersion: DEMO_POLICY_VERSION, privacyVersion: DEMO_POLICY_VERSION },
        });
        return u;
      });
      return { user: { id: user.id, email: user.email, name: user.displayName, status: user.status } };
    } catch (error) {
      // 동시 가입 경쟁: users.email UNIQUE 위반을 409로 변환
      if (isUniqueViolation(error)) throw AuthErrors.emailTaken();
      throw error;
    }
  }

  /**
   * 로그인. 실패 사유(계정 없음/비밀번호 불일치)를 구분해 공개하지 않으며,
   * 계정이 없거나 비밀번호가 없는 계정도 더미 해시로 같은 비용의 검증을 수행한다.
   */
  async login(dto: LoginDto, meta: RequestMeta): Promise<{ tokens: IssuedTokens; response: AuthSessionResponse }> {
    await this.rateLimit.assertLoginAllowed(dto.email, meta.ip);
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true, passwordHash: true, status: true, deletedAt: true, memberships: { select: membershipSelect, orderBy: { createdAt: 'asc' } } },
    });
    const ok = await this.passwords.verify(dto.password, user?.passwordHash);
    if (!user || !ok) {
      await this.rateLimit.recordLoginFailure(dto.email, meta.ip);
      await this.audit.record({ action: 'LOGIN_FAILED', result: 'FAILURE', actorUserId: user?.id ?? null, resourceType: 'User', resourceId: user?.id ?? null, requestId: meta.requestId, metadata: { reason: 'INVALID_CREDENTIALS' } });
      throw AuthErrors.invalidCredentials();
    }
    if (user.status !== 'ACTIVE' || user.deletedAt) {
      await this.audit.record({ action: 'LOGIN_FAILED', result: 'FAILURE', actorUserId: user.id, resourceType: 'User', resourceId: user.id, requestId: meta.requestId, metadata: { reason: 'ACCOUNT_INACTIVE' } });
      throw AuthErrors.accountInactive();
    }
    const membership = user.memberships.find(isUsableMembership);
    if (!membership) {
      await this.audit.record({ action: 'LOGIN_FAILED', result: 'FAILURE', actorUserId: user.id, resourceType: 'User', resourceId: user.id, requestId: meta.requestId, metadata: { reason: 'NO_ACTIVE_MEMBERSHIP' } });
      throw AuthErrors.accountInactive();
    }

    const rehash = user.passwordHash && this.passwords.needsRehash(user.passwordHash) ? await this.passwords.hash(dto.password) : null;
    const tokens = await this.prisma.$transaction(async (tx) => {
      const issued = await this.sessions.create(tx, { userId: user.id, membershipId: membership.id, organizationId: membership.organizationId, role: membership.role, userAgent: meta.userAgent });
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), ...(rehash ? { passwordHash: rehash } : {}) } });
      await this.audit.write(tx, { action: 'LOGIN', actorUserId: user.id, organizationId: membership.organizationId, resourceType: 'AuthSession', resourceId: issued.sessionId, requestId: meta.requestId, metadata: { role: membership.role } });
      return issued;
    });
    await this.rateLimit.clearLoginFailures(dto.email, meta.ip);
    return { tokens, response: await this.sessionResponse(user.id, tokens.sessionId) };
  }

  /** 세션 응답(현재 사용자·활성 Membership·전환 가능한 Membership). 민감 필드는 select하지 않는다. */
  async sessionResponse(userId: string, sessionId: string): Promise<AuthSessionResponse> {
    const session = await this.prisma.authSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: {
        id: true,
        expiresAt: true,
        membershipId: true,
        user: { select: { id: true, email: true, displayName: true, status: true, memberships: { select: membershipSelect, orderBy: { createdAt: 'asc' } } } },
      },
    });
    if (session.user.id !== userId) throw AuthErrors.unauthorized();
    const usable = session.user.memberships.filter(isUsableMembership);
    const active = usable.find((m) => m.id === session.membershipId);
    if (!active) throw AuthErrors.accountInactive();
    return {
      user: { id: session.user.id, email: session.user.email, name: session.user.displayName, status: session.user.status },
      activeMembership: toMembershipView(active),
      memberships: usable.map(toMembershipView),
      session: { id: session.id, expiresAt: session.expiresAt.toISOString() },
    };
  }

  me(ctx: AuthContext) {
    return this.sessionResponse(ctx.userId, ctx.sessionId);
  }

  /** 로그아웃(멱등): 세션이 없어도 성공으로 처리하고 Cookie는 항상 정리한다 */
  async logout(sessionId: string | null, meta: RequestMeta) {
    if (!sessionId) return { revoked: false };
    const owner = await this.prisma.authSession.findUnique({ where: { id: sessionId }, select: { userId: true, membership: { select: { organizationId: true } } } });
    const revoked = await this.prisma.$transaction(async (tx) => {
      const changed = await this.sessions.revokeSession(sessionId, 'LOGOUT', tx);
      if (changed && owner) {
        await this.audit.write(tx, { action: 'LOGOUT', actorUserId: owner.userId, organizationId: owner.membership.organizationId, resourceType: 'AuthSession', resourceId: sessionId, requestId: meta.requestId });
      }
      return changed;
    });
    if (revoked) this.liveBus?.publish({ kind: 'AUTH_SESSION_REVOKED', authSessionId: sessionId });
    return { revoked };
  }

  async logoutAll(ctx: AuthContext, meta: RequestMeta) {
    const count = await this.prisma.$transaction(async (tx) => {
      const n = await this.sessions.revokeAllForUser(ctx.userId, 'LOGOUT_ALL', tx);
      await this.audit.write(tx, { action: 'LOGOUT_ALL', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'User', resourceId: ctx.userId, requestId: meta.requestId, metadata: { sessions: n } });
      return n;
    });
    this.liveBus?.publish({ kind: 'USER_SESSIONS_REVOKED', userId: ctx.userId });
    return { revokedSessions: count };
  }

  async listSessions(ctx: AuthContext): Promise<SessionView[]> {
    const rows = await this.sessions.listForUser(ctx.userId);
    const now = Date.now();
    return rows.map((s) => ({
      id: s.id,
      device: describeDevice(s.userAgent),
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      current: s.id === ctx.sessionId,
      expired: s.expiresAt.getTime() <= now,
    }));
  }

  /** 본인 소유 세션만 종료. 다른 사용자의 세션 ID는 존재 여부를 드러내지 않고 404 */
  async revokeOwnSession(ctx: AuthContext, sessionId: string, meta: RequestMeta) {
    const target = await this.prisma.authSession.findFirst({ where: { id: sessionId, userId: ctx.userId, revokedAt: null }, select: { id: true } });
    if (!target) {
      await this.audit.record({ action: 'ACCESS_DENIED', result: 'FAILURE', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'AuthSession', resourceId: sessionId, requestId: meta.requestId, metadata: { reason: 'SESSION_NOT_OWNED' } });
      throw AuthErrors.notFound();
    }
    await this.prisma.$transaction(async (tx) => {
      await this.sessions.revokeSession(sessionId, 'SESSION_REVOKED', tx);
      await this.audit.write(tx, { action: 'SESSION_REVOKED', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'AuthSession', resourceId: sessionId, requestId: meta.requestId });
    });
    this.liveBus?.publish({ kind: 'AUTH_SESSION_REVOKED', authSessionId: sessionId });
    return { revoked: true, current: sessionId === ctx.sessionId };
  }

  /** 비밀번호 변경 → 모든 세션 폐기(현재 세션 포함) → 재로그인 필요 */
  async changePassword(ctx: AuthContext, dto: ChangePasswordDto, meta: RequestMeta) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { passwordHash: true } });
    if (!(await this.passwords.verify(dto.currentPassword, user.passwordHash))) {
      await this.audit.record({ action: 'PASSWORD_CHANGED', result: 'FAILURE', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'User', resourceId: ctx.userId, requestId: meta.requestId, metadata: { reason: 'CURRENT_PASSWORD_MISMATCH' } });
      throw new AppException('AUTH_INVALID_CREDENTIALS', '현재 비밀번호가 올바르지 않습니다.', HttpStatus.BAD_REQUEST, [{ field: 'currentPassword', reason: 'mismatch' }]);
    }
    if (dto.currentPassword.normalize('NFC') === dto.newPassword.normalize('NFC')) {
      throw new AppException('VALIDATION_ERROR', '새 비밀번호는 현재 비밀번호와 달라야 합니다.', HttpStatus.BAD_REQUEST, [{ field: 'newPassword', reason: 'sameAsCurrent' }]);
    }
    const hash = await this.passwords.hash(dto.newPassword);
    const revoked = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: ctx.userId }, data: { passwordHash: hash, passwordChangedAt: new Date() } });
      const n = await this.sessions.revokeAllForUser(ctx.userId, 'PASSWORD_CHANGED', tx);
      await this.audit.write(tx, { action: 'PASSWORD_CHANGED', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'User', resourceId: ctx.userId, requestId: meta.requestId, metadata: { revokedSessions: n } });
      return n;
    });
    this.liveBus?.publish({ kind: 'USER_SESSIONS_REVOKED', userId: ctx.userId });
    return { reauthenticationRequired: true, revokedSessions: revoked };
  }

  /** 기관 전환: 본인 소유·활성 Membership·활성 기관만. 같은 세션의 컨텍스트를 바꾸고 토큰을 교체한다. */
  async switchOrganization(ctx: AuthContext, membershipId: string, meta: RequestMeta): Promise<{ tokens: IssuedTokens; response: AuthSessionResponse }> {
    const target = await this.prisma.membership.findFirst({ where: { id: membershipId, userId: ctx.userId }, select: membershipSelect });
    if (!target || !isUsableMembership(target)) {
      await this.audit.record({ action: 'ACCESS_DENIED', result: 'FAILURE', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'Membership', resourceId: membershipId, requestId: meta.requestId, metadata: { reason: 'SWITCH_NOT_ALLOWED' } });
      throw AuthErrors.organizationForbidden();
    }
    const tokens = await this.prisma.$transaction(async (tx) => {
      const issued = await this.sessions.switchMembership(tx, ctx.sessionId, { userId: ctx.userId, membershipId: target.id, organizationId: target.organizationId, role: target.role });
      await this.audit.write(tx, {
        action: 'ORGANIZATION_SWITCHED',
        actorUserId: ctx.userId,
        organizationId: target.organizationId,
        resourceType: 'AuthSession',
        resourceId: ctx.sessionId,
        requestId: meta.requestId,
        metadata: { fromOrganizationId: ctx.organizationId, role: target.role },
      });
      return issued;
    });
    // 기관 전환: 같은 AuthSession의 이전 기관 컨텍스트로 연결된 Socket은 재검증에서 거부된다
    this.liveBus?.publish({ kind: 'AUTH_SESSION_REVOKED', authSessionId: ctx.sessionId });
    return { tokens, response: await this.sessionResponse(ctx.userId, tokens.sessionId) };
  }
}
