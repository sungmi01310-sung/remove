import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiForbiddenResponse, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CreateInvitationDto } from '../auth/dto/create-invitation.dto.js';
import { UpdateMembershipStatusDto } from '../auth/dto/membership-status.dto.js';
import { OrganizationGuard } from '../auth/guards/organization.guard.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { InvitationService } from '../auth/services/invitation.service.js';
import { requestMeta } from '../auth/services/request-meta.js';
import { OrganizationsService } from './organizations.service.js';

/** 기관 ADMIN 전용. RolesGuard(전역) → OrganizationGuard(:organizationId == 현재 기관) 순으로 검증한다. */
@ApiTags('Organizations')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiForbiddenResponse({ description: 'AUTH_ROLE_FORBIDDEN(ADMIN 아님) · AUTH_ORGANIZATION_FORBIDDEN(다른 기관)' })
@Roles('ADMIN')
@UseGuards(OrganizationGuard)
@Controller('organizations/:organizationId')
export class OrganizationsController {
  constructor(
    private readonly orgs: OrganizationsService,
    private readonly invitations: InvitationService,
  ) {}

  @Get()
  @ApiOperation({ summary: '기관 상태·운영 통계', description: '역할·상태별 Membership 수, 활성 세션 수. 임상 데이터 없음.' })
  overview(@Param('organizationId', new ParseUUIDPipe()) _id: string, @CurrentUser() ctx: AuthContext) {
    return this.orgs.overview(ctx);
  }

  @Get('members')
  @ApiOperation({ summary: '기관 구성원 목록', description: '이름·이메일·역할·상태·최근 로그인만 반환한다.' })
  members(@Param('organizationId', new ParseUUIDPipe()) _id: string, @CurrentUser() ctx: AuthContext) {
    return this.orgs.members(ctx);
  }

  @Patch('members/:membershipId/status')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: 'Membership 활성/비활성', description: '비활성화하면 해당 Membership으로 열린 세션이 즉시 폐기된다. 본인 변경 불가.' })
  setStatus(
    @Param('organizationId', new ParseUUIDPipe()) _id: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() dto: UpdateMembershipStatusDto,
    @CurrentUser() ctx: AuthContext,
    @Req() req: Request,
  ) {
    return this.orgs.setMembershipStatus(ctx, membershipId, dto.status, req.requestId);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: '기관 감사 로그(최근 100건)' })
  auditLogs(@Param('organizationId', new ParseUUIDPipe()) _id: string, @CurrentUser() ctx: AuthContext) {
    return this.orgs.auditLogs(ctx);
  }

  @Get('invitations')
  @ApiTags('Invitations')
  @ApiOperation({ summary: '치료사 초대 목록' })
  listInvitations(@Param('organizationId', new ParseUUIDPipe()) _id: string, @CurrentUser() ctx: AuthContext) {
    return this.invitations.list(ctx);
  }

  @Post('invitations')
  @ApiTags('Invitations')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '치료사 초대 생성', description: '일회성 토큰을 발급한다(DB에는 해시만). 이메일 발송은 미연동이며, 개발 환경에서 EXPOSE_DEV_INVITATION_TOKEN=true일 때만 응답에 토큰이 포함된다.' })
  createInvitation(@Param('organizationId', new ParseUUIDPipe()) _id: string, @Body() dto: CreateInvitationDto, @CurrentUser() ctx: AuthContext, @Req() req: Request) {
    return this.invitations.create(ctx, { email: dto.email, role: dto.role }, requestMeta(req));
  }
}
