import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { InvitationView } from '@remove/shared-types';
import { AuditService } from '../../audit/audit.service.js';
import { AppException } from '../../common/errors/app-exception.js';
import { AuthErrors } from '../../common/errors/auth-errors.js';
import { isUniqueViolation } from '../../common/errors/domain-errors.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AcceptInvitationDto } from '../dto/accept-invitation.dto.js';
import type { AuthContext } from '../interfaces/auth-context.interface.js';
import { PasswordService } from './password.service.js';
import type { RequestMeta } from './request-meta.js';
import { generateOpaqueToken, sha256Hex } from './token.service.js';

/**
 * 치료사 초대(일회성 토큰).
 * - 발급: 기관 ADMIN만, 자기 기관에만(OrganizationGuard + 서비스에서 ctx.organizationId 사용). 토큰 원문은 저장·로그하지 않는다.
 * - 이메일 서비스 미연동: EXPOSE_DEV_INVITATION_TOKEN=true(개발 전용)일 때만 응답에 토큰을 포함한다.
 * - 수락: 기존 계정은 그 계정으로 로그인한 상태에서만 연결(초대로 비밀번호 변경·계정 탈취 불가), 신규 계정은 이름·비밀번호로 생성.
 */
@Injectable()
export class InvitationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly passwords: PasswordService,
  ) {}

  async create(ctx: AuthContext, input: { email: string; role: 'THERAPIST' }, meta: RequestMeta): Promise<InvitationView> {
    const existing = await this.prisma.membership.findFirst({ where: { organizationId: ctx.organizationId, user: { email: input.email } }, select: { id: true } });
    if (existing) throw new AppException('VALIDATION_ERROR', '이미 이 기관에 소속된 사용자입니다.', HttpStatus.CONFLICT, [{ field: 'email', reason: 'alreadyMember' }]);

    const token = generateOpaqueToken();
    const invitation = await this.prisma.$transaction(async (tx) => {
      // 같은 이메일의 이전 미수락 초대는 폐기(가장 최근 초대만 유효)
      await tx.therapistInvitation.updateMany({ where: { organizationId: ctx.organizationId, email: input.email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
      const inv = await tx.therapistInvitation.create({
        data: { organizationId: ctx.organizationId, email: input.email, role: input.role, tokenHash: sha256Hex(token), invitedByUserId: ctx.userId, expiresAt: new Date(Date.now() + this.config.invitationTtlMs) },
      });
      await this.audit.write(tx, { action: 'INVITATION_CREATED', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'TherapistInvitation', resourceId: inv.id, requestId: meta.requestId, metadata: { role: input.role } });
      return inv;
    });
    return {
      id: invitation.id,
      organizationId: invitation.organizationId,
      email: invitation.email,
      role: 'THERAPIST',
      expiresAt: invitation.expiresAt.toISOString(),
      ...(this.config.exposeDevInvitationToken ? { devInvitationToken: token } : {}),
    };
  }

  async list(ctx: AuthContext) {
    const rows = await this.prisma.therapistInvitation.findMany({
      where: { organizationId: ctx.organizationId, role: 'THERAPIST' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, email: true, role: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdAt: true },
    });
    const now = Date.now();
    return rows.map((r) => ({
      ...r,
      status: r.acceptedAt ? 'ACCEPTED' : r.revokedAt ? 'REVOKED' : r.expiresAt.getTime() <= now ? 'EXPIRED' : 'PENDING',
    }));
  }

  private async findValid(token: string) {
    const inv = await this.prisma.therapistInvitation.findUnique({ where: { tokenHash: sha256Hex(token) }, include: { organization: { select: { name: true, isActive: true, deletedAt: true } } } });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt.getTime() <= Date.now() || !inv.organization.isActive || inv.organization.deletedAt) throw AuthErrors.invitationInvalid();
    return inv;
  }

  /** 수락 화면용 미리보기: 기관명·이메일·계정 존재 여부(초대 토큰 보유자에게만) */
  async preview(token: string) {
    const inv = await this.findValid(token);
    const account = await this.prisma.user.findUnique({ where: { email: inv.email }, select: { id: true } });
    return { organizationName: inv.organization.name, email: inv.email, role: inv.role, expiresAt: inv.expiresAt.toISOString(), accountExists: Boolean(account), patientDisplayName: inv.patientDisplayName };
  }

  async accept(dto: AcceptInvitationDto, ctx: AuthContext | undefined, meta: RequestMeta) {
    const inv = await this.findValid(dto.token);
    const existingUser = await this.prisma.user.findUnique({ where: { email: inv.email }, select: { id: true, status: true } });

    if (existingUser) {
      // 기존 계정: 반드시 그 계정으로 로그인한 상태여야 한다(이메일 일치 = 같은 사용자 ID). 비밀번호·이름은 변경하지 않는다.
      if (!ctx || ctx.userId !== existingUser.id) {
        throw new AppException('AUTH_UNAUTHORIZED', '초대받은 이메일의 계정으로 로그인한 뒤 수락해주세요.', HttpStatus.UNAUTHORIZED);
      }
      if (dto.password || dto.name) throw new AppException('VALIDATION_ERROR', '기존 계정 연결 시에는 이름·비밀번호를 보내지 않습니다.', HttpStatus.BAD_REQUEST);
      if (existingUser.status !== 'ACTIVE') throw AuthErrors.accountInactive();
    } else if (!dto.name || !dto.password) {
      throw new AppException('VALIDATION_ERROR', '새 계정을 만들려면 이름과 비밀번호가 필요합니다.', HttpStatus.BAD_REQUEST, [
        ...(dto.name ? [] : [{ field: 'name', reason: 'required' }]),
        ...(dto.password ? [] : [{ field: 'password', reason: 'required' }]),
      ]);
    }

    const passwordHash = existingUser ? null : await this.passwords.hash(dto.password!);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const userId =
          existingUser?.id ??
          (await tx.user.create({ data: { email: inv.email, displayName: dto.name!, passwordHash, status: 'ACTIVE', passwordChangedAt: new Date() } })).id;
        // 원자적 사용 처리(수락 시각·수락자를 함께 기록 — CHECK 제약): 동시에 두 번 수락해도 하나만 성공하고 나머지는 롤백
        const claimed = await tx.therapistInvitation.updateMany({
          where: { id: inv.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          data: { acceptedAt: new Date(), acceptedByUserId: userId },
        });
        if (claimed.count !== 1) throw AuthErrors.invitationInvalid();
        const already = await tx.membership.findUnique({ where: { organizationId_userId: { organizationId: inv.organizationId, userId } }, select: { id: true } });
        if (already) throw AuthErrors.invitationInvalid();

        const role = inv.role === 'PATIENT' ? 'PATIENT' : 'THERAPIST';
        const m = await tx.membership.create({ data: { organizationId: inv.organizationId, userId, role, status: 'ACTIVE', joinedAt: new Date() } });
        if (role === 'PATIENT') {
          // STEP 06: 관리자가 예약한 환자 코드·표시 이름으로 환자 프로필 생성(같은 트랜잭션). 공개 가입 기관 소속은 그대로 유지된다.
          const patient = await tx.patient.create({
            data: { organizationId: inv.organizationId, membershipId: m.id, patientCode: inv.patientCode!, displayName: inv.patientDisplayName!, birthYear: inv.patientBirthYear, status: 'ACTIVE', registeredAt: new Date() },
          });
          await this.audit.write(tx, { action: 'PATIENT_REGISTERED', actorUserId: userId, actorMembershipId: m.id, organizationId: inv.organizationId, resourceType: 'Patient', resourceId: patient.id, requestId: meta.requestId, metadata: { via: 'INVITATION' } });
        } else {
          await tx.therapist.create({
            data: { organizationId: inv.organizationId, membershipId: m.id, therapistCode: `T-${randomBytes(4).toString('hex').toUpperCase()}`, displayName: dto.name ?? ctx?.name ?? '치료사' },
          });
        }
        if (!existingUser) {
          await this.audit.write(tx, { action: 'USER_REGISTERED', actorUserId: userId, organizationId: inv.organizationId, resourceType: 'User', resourceId: userId, requestId: meta.requestId, metadata: { via: 'INVITATION' } });
        }
        await this.audit.write(tx, { action: 'INVITATION_ACCEPTED', actorUserId: userId, organizationId: inv.organizationId, resourceType: 'TherapistInvitation', resourceId: inv.id, requestId: meta.requestId, metadata: { role, membershipId: m.id } });
        return { organizationId: inv.organizationId, organizationName: inv.organization.name, role, membershipId: m.id, accountCreated: !existingUser };
      });
    } catch (error) {
      if (isUniqueViolation(error) && JSON.stringify((error as { meta?: unknown }).meta ?? {}).includes('patient_code')) {
        throw new AppException('PATIENT_CODE_TAKEN', '예약된 환자 코드가 이미 사용 중입니다. 기관 관리자에게 문의해주세요.', HttpStatus.CONFLICT);
      }
      if (isUniqueViolation(error)) throw AuthErrors.invitationInvalid();
      throw error;
    }
  }
}
