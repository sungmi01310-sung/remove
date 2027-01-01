import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service.js';
import { AuthErrors } from '../../common/errors/auth-errors.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuthContext } from '../interfaces/auth-context.interface.js';
import type { JwtPayload } from '../interfaces/jwt-payload.interface.js';
import { sha256Hex, TokenService } from './token.service.js';

type Tx = Prisma.TransactionClient;

export type RevokeReason = 'LOGOUT' | 'LOGOUT_ALL' | 'SESSION_REVOKED' | 'PASSWORD_CHANGED' | 'REFRESH_REUSE' | 'MEMBERSHIP_CHANGED';

/** lastSeenAt 갱신 간격 — 매 요청 쓰기를 피한다 */
const LAST_SEEN_INTERVAL_MS = 5 * 60_000;

const contextInclude = {
  user: { select: { id: true, email: true, displayName: true, status: true, deletedAt: true } },
  membership: {
    select: {
      id: true,
      organizationId: true,
      role: true,
      status: true,
      organization: { select: { name: true, isActive: true, deletedAt: true } },
      patient: { select: { id: true, deletedAt: true } },
      therapist: { select: { id: true, deletedAt: true } },
    },
  },
} satisfies Prisma.AuthSessionInclude;

/** resolveContext 조회 한 줄. contextInclude와 같은 항목을 확인한다 */
interface ContextRow {
  id: string;
  userId: string;
  membershipId: string;
  revokedAt: Date | null;
  expiresAt: Date;
  lastSeenAt: Date;
  email: string;
  displayName: string;
  userStatus: string;
  userDeletedAt: Date | null;
  organizationId: string;
  role: AuthContext['role'];
  status: string;
  organizationName: string;
  organizationActive: boolean;
  organizationDeletedAt: Date | null;
  patientId: string | null;
  patientDeletedAt: Date | null;
  therapistId: string | null;
  therapistDeletedAt: Date | null;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  expiresAt: Date;
}

/** Membership이 로그인·전환에 사용 가능한지(활성 Membership + 활성 기관 + 프로필 삭제 안 됨) */
export function isUsableMembership(m: {
  status: string;
  organization: { isActive: boolean; deletedAt: Date | null };
  role?: string;
  patient?: { deletedAt: Date | null } | null;
  therapist?: { deletedAt: Date | null } | null;
}): boolean {
  if (m.status !== 'ACTIVE' || !m.organization.isActive || m.organization.deletedAt) return false;
  if (m.role === 'PATIENT' && m.patient?.deletedAt) return false;
  if (m.role === 'THERAPIST' && m.therapist?.deletedAt) return false;
  return true;
}

/**
 * 서버 측 인증 세션. PostgreSQL이 권위 있는 원본이며 모든 보호 요청에서 상태를 다시 확인한다.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  /** 새 세션 + 첫 Refresh Credential 생성(트랜잭션 내부에서 호출) */
  async create(tx: Tx, input: { userId: string; membershipId: string; organizationId: string; role: AuthContext['role']; userAgent?: string }): Promise<IssuedTokens> {
    const expiresAt = new Date(Date.now() + this.config.sessionTtlMs);
    const session = await tx.authSession.create({
      data: { userId: input.userId, membershipId: input.membershipId, userAgent: input.userAgent?.slice(0, 256) || null, expiresAt },
    });
    const refresh = this.tokens.newRefreshToken();
    await tx.refreshCredential.create({ data: { sessionId: session.id, tokenHash: refresh.hash, expiresAt } });
    const accessToken = await this.tokens.signAccessToken({ sub: input.userId, sid: session.id, membershipId: input.membershipId, organizationId: input.organizationId, role: input.role });
    return { accessToken, refreshToken: refresh.token, sessionId: session.id, expiresAt };
  }

  /**
   * Access Token(서명·만료·iss·aud는 passport-jwt가 이미 검증) → DB 상태 검증 → AuthContext.
   * 모든 인증 요청이 거치므로 조인 한 번으로 읽는다(STEP 20: 관계별로 나눠 읽던 SQL 6개를 1개로).
   * 세션 폐기·만료, 사용자 비활성, Membership 비활성/변경, 기관 비활성, 기관 전환 전 토큰을 모두 거부한다.
   */
  async resolveContext(payload: JwtPayload): Promise<AuthContext> {
    if (!payload?.sid || !payload.sub || !payload.membershipId) throw AuthErrors.unauthorized();
    const [s] = await this.prisma.$queryRaw<ContextRow[]>`
      SELECT s.id, s.user_id AS "userId", s.membership_id AS "membershipId", s.revoked_at AS "revokedAt", s.expires_at AS "expiresAt", s.last_seen_at AS "lastSeenAt",
             u.email, u.display_name AS "displayName", u.status::text AS "userStatus", u.deleted_at AS "userDeletedAt",
             m.organization_id AS "organizationId", m.role::text AS role, m.status::text AS status,
             o.name AS "organizationName", o.is_active AS "organizationActive", o.deleted_at AS "organizationDeletedAt",
             p.id AS "patientId", p.deleted_at AS "patientDeletedAt", t.id AS "therapistId", t.deleted_at AS "therapistDeletedAt"
      FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      JOIN memberships m ON m.id = s.membership_id
      JOIN organizations o ON o.id = m.organization_id
      LEFT JOIN patients p ON p.membership_id = m.id
      LEFT JOIN therapists t ON t.membership_id = m.id
      WHERE s.id = ${payload.sid}::uuid`;
    if (!s || s.userId !== payload.sub) throw AuthErrors.unauthorized();
    if (s.revokedAt || s.expiresAt.getTime() <= Date.now()) throw AuthErrors.sessionRevoked();
    if (s.userStatus !== 'ACTIVE' || s.userDeletedAt) throw AuthErrors.accountInactive();
    // 기관 전환 후에는 세션의 활성 Membership이 바뀌므로 이전 컨텍스트 토큰은 여기서 거부된다.
    if (s.membershipId !== payload.membershipId || s.organizationId !== payload.organizationId) throw AuthErrors.sessionRevoked();
    const usable = isUsableMembership({
      status: s.status,
      role: s.role,
      organization: { isActive: s.organizationActive, deletedAt: s.organizationDeletedAt },
      patient: { deletedAt: s.patientDeletedAt },
      therapist: { deletedAt: s.therapistDeletedAt },
    });
    if (!usable) throw AuthErrors.accountInactive();

    if (Date.now() - s.lastSeenAt.getTime() > LAST_SEEN_INTERVAL_MS) {
      void this.prisma.authSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
    }

    return {
      userId: s.userId,
      sessionId: s.id,
      membershipId: s.membershipId,
      organizationId: s.organizationId,
      organizationName: s.organizationName,
      role: s.role,
      patientId: s.role === 'PATIENT' ? s.patientId : null,
      therapistId: s.role === 'THERAPIST' ? s.therapistId : null,
      email: s.email,
      name: s.displayName,
    };
  }

  /** CSRF 결합 확인용: Refresh Cookie가 가리키는 세션 ID(유효성은 확인하지 않음) */
  async sessionIdForRefreshToken(token: string | undefined): Promise<string | null> {
    if (!token || token.length > 128) return null;
    const cred = await this.prisma.refreshCredential.findUnique({ where: { tokenHash: sha256Hex(token) }, select: { sessionId: true } });
    return cred?.sessionId ?? null;
  }

  /**
   * Refresh Token Rotation.
   * 1) 해시로 Credential 조회  2) 이미 사용·폐기된 토큰이면 재사용(탈취) → 세션 폐기 + 감사 로그 + 401
   * 3) 세션·만료·사용자·Membership 확인  4) 조건부 UPDATE(usedAt IS NULL)로 원자적 사용 처리 —
   *    동시에 같은 토큰으로 두 요청이 와도 하나만 count=1을 얻고, 나머지는 재사용으로 처리된다.
   * 5) 새 Credential 발급(세션 절대 만료 시각 유지) + 이전 Credential.replacedById 연결  6) 새 Access Token
   */
  async rotate(refreshToken: string | undefined, requestId?: string): Promise<IssuedTokens & { userId: string; organizationId: string }> {
    if (!refreshToken || refreshToken.length > 128) throw AuthErrors.refreshInvalid();
    const tokenHash = sha256Hex(refreshToken);
    const cred = await this.prisma.refreshCredential.findUnique({
      where: { tokenHash },
      include: { session: { include: contextInclude } },
    });
    if (!cred) throw AuthErrors.refreshInvalid();
    const s = cred.session;

    if (cred.usedAt || cred.revokedAt) {
      // 이미 사용된 토큰의 재제출: 세션이 아직 살아 있으면 탈취 가능성으로 보고 즉시 폐기한다.
      if (cred.usedAt && !s.revokedAt) {
        await this.revokeSession(s.id, 'REFRESH_REUSE');
        await this.audit.record({ action: 'REFRESH_TOKEN_REUSE_DETECTED', result: 'FAILURE', actorUserId: s.userId, organizationId: s.membership.organizationId, resourceType: 'AuthSession', resourceId: s.id, requestId });
        throw AuthErrors.refreshReused();
      }
      throw AuthErrors.refreshInvalid();
    }

    const now = Date.now();
    if (s.revokedAt) throw AuthErrors.sessionRevoked();
    if (cred.expiresAt.getTime() <= now || s.expiresAt.getTime() <= now) throw AuthErrors.refreshInvalid();
    if (s.user.status !== 'ACTIVE' || s.user.deletedAt) throw AuthErrors.accountInactive();
    if (!isUsableMembership(s.membership)) throw AuthErrors.accountInactive();

    const next = this.tokens.newRefreshToken();
    const won = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.refreshCredential.updateMany({ where: { id: cred.id, usedAt: null, revokedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count !== 1) return false;
      const created = await tx.refreshCredential.create({ data: { sessionId: s.id, tokenHash: next.hash, expiresAt: s.expiresAt } });
      await tx.refreshCredential.update({ where: { id: cred.id }, data: { replacedById: created.id } });
      await tx.authSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
      await this.audit.write(tx, { action: 'TOKEN_REFRESHED', actorUserId: s.userId, organizationId: s.membership.organizationId, resourceType: 'AuthSession', resourceId: s.id, requestId });
      return true;
    });

    if (!won) {
      // 경쟁 요청이 먼저 사용 처리함 → 같은 토큰이 두 번 제시된 것이므로 재사용 정책 적용
      await this.revokeSession(s.id, 'REFRESH_REUSE');
      await this.audit.record({ action: 'REFRESH_TOKEN_REUSE_DETECTED', result: 'FAILURE', actorUserId: s.userId, organizationId: s.membership.organizationId, resourceType: 'AuthSession', resourceId: s.id, requestId, metadata: { concurrent: true } });
      throw AuthErrors.refreshReused();
    }

    const accessToken = await this.tokens.signAccessToken({ sub: s.userId, sid: s.id, membershipId: s.membershipId, organizationId: s.membership.organizationId, role: s.membership.role });
    return { accessToken, refreshToken: next.token, sessionId: s.id, expiresAt: s.expiresAt, userId: s.userId, organizationId: s.membership.organizationId };
  }

  /** 세션 폐기 + 남은 Credential 무효화(멱등) */
  async revokeSession(sessionId: string, reason: RevokeReason, tx?: Tx): Promise<boolean> {
    const run = async (db: Tx) => {
      const res = await db.authSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: reason } });
      await db.refreshCredential.updateMany({ where: { sessionId, revokedAt: null, usedAt: null }, data: { revokedAt: new Date() } });
      return res.count > 0;
    };
    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  /** 사용자의 모든 활성 세션 폐기. 반환: 폐기한 세션 수 */
  async revokeAllForUser(userId: string, reason: RevokeReason, tx?: Tx): Promise<number> {
    const run = async (db: Tx) => {
      const sessions = await db.authSession.findMany({ where: { userId, revokedAt: null }, select: { id: true } });
      const ids = sessions.map((x) => x.id);
      if (ids.length === 0) return 0;
      await db.authSession.updateMany({ where: { id: { in: ids }, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: reason } });
      await db.refreshCredential.updateMany({ where: { sessionId: { in: ids }, revokedAt: null, usedAt: null }, data: { revokedAt: new Date() } });
      return ids.length;
    };
    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  async listForUser(userId: string) {
    return this.prisma.authSession.findMany({
      where: { userId, revokedAt: null },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, userAgent: true, createdAt: true, lastSeenAt: true, expiresAt: true },
    });
  }

  /** 기관 전환: 세션의 활성 Membership 변경 + Refresh 교체(이전 Credential 폐기) + 새 Access Token */
  async switchMembership(tx: Tx, sessionId: string, target: { userId: string; membershipId: string; organizationId: string; role: AuthContext['role'] }): Promise<IssuedTokens> {
    const session = await tx.authSession.update({ where: { id: sessionId }, data: { membershipId: target.membershipId, lastSeenAt: new Date() } });
    await tx.refreshCredential.updateMany({ where: { sessionId, revokedAt: null, usedAt: null }, data: { revokedAt: new Date() } });
    const refresh = this.tokens.newRefreshToken();
    await tx.refreshCredential.create({ data: { sessionId, tokenHash: refresh.hash, expiresAt: session.expiresAt } });
    const accessToken = await this.tokens.signAccessToken({ sub: target.userId, sid: sessionId, membershipId: target.membershipId, organizationId: target.organizationId, role: target.role });
    return { accessToken, refreshToken: refresh.token, sessionId, expiresAt: session.expiresAt };
  }
}
