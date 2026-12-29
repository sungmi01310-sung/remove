import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { RateLimit, RateLimitGuard } from '../rate-limit/rate-limit.guard.js';
import { AuthService } from './auth.service.js';
import { CsrfBoundToRefreshSession } from './decorators/csrf-binding.decorator.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { Public } from './decorators/public.decorator.js';
import { AcceptInvitationDto, InvitationTokenDto } from './dto/accept-invitation.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { SwitchOrganizationDto } from './dto/switch-organization.dto.js';
import type { AuthContext } from './interfaces/auth-context.interface.js';
import { AuthCookieService } from './services/auth-cookie.service.js';
import { ANONYMOUS_BINDING, CsrfService } from './services/csrf.service.js';
import { InvitationService } from './services/invitation.service.js';
import { requestMeta } from './services/request-meta.js';
import type { IssuedTokens } from './services/session.service.js';
import { SessionService } from './services/session.service.js';

const CSRF_DOC = { name: CSRF_HEADER, required: true, description: 'GET /auth/csrf 로 받은 remove_csrf Cookie 값과 같은 값' } as const;
const refreshCookieOf = (req: Request) => {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[AUTH_COOKIE.refresh];
  return typeof v === 'string' ? v : undefined;
};

@ApiTags('Authentication')
@Controller('auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly cookies: AuthCookieService,
    private readonly csrf: CsrfService,
    private readonly invitations: InvitationService,
  ) {}

  private setSessionCookies(res: Response, tokens: IssuedTokens) {
    this.cookies.setAccess(res, tokens.accessToken);
    this.cookies.setRefresh(res, tokens.refreshToken, tokens.expiresAt);
    this.cookies.setCsrf(res, this.csrf.issue(tokens.sessionId));
  }

  private resetToAnonymous(res: Response) {
    this.cookies.clearAuth(res);
    this.cookies.setCsrf(res, this.csrf.issue(ANONYMOUS_BINDING));
  }

  @Public()
  @Get('csrf')
  @ApiOperation({ summary: 'CSRF 토큰 초기화', description: '현재 세션(로그인 전이면 익명)에 결합된 CSRF 토큰을 remove_csrf Cookie로 설정하고 본문으로도 반환한다.' })
  @ApiOkResponse({ description: '{ csrfToken }' })
  issueCsrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = this.csrf.issue(req.auth?.sessionId ?? ANONYMOUS_BINDING);
    this.cookies.setCsrf(res, token);
    return { csrfToken: token };
  }

  @Public()
  @Post('register')
  @RateLimit('register')
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '회원가입(환자)', description: '서버가 지정한 공개 가입 기관에 PATIENT 계정을 만든다. role·organizationId·status 필드는 거부된다. 가입 후 별도로 로그인한다.' })
  @ApiOkResponse({ description: '{ user: { id, email, name, status } }' })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR — 이메일 형식, 비밀번호 정책(15자 이상), 필수 동의, 허용되지 않은 필드' })
  @ApiConflictResponse({ description: 'AUTH_EMAIL_TAKEN' })
  @ApiForbiddenResponse({ description: 'AUTH_CSRF_INVALID · AUTH_REGISTRATION_DISABLED' })
  @ApiTooManyRequestsResponse({ description: 'AUTH_RATE_LIMITED' })
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.auth.register(dto, requestMeta(req));
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @RateLimit('login')
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '로그인', description: '성공 시 remove_at·remove_rt(HttpOnly)·remove_csrf Cookie를 설정한다. 토큰은 응답 본문에 없다.' })
  @ApiOkResponse({ description: 'AuthSessionResponse { user, activeMembership, memberships, session }' })
  @ApiUnauthorizedResponse({ description: 'AUTH_INVALID_CREDENTIALS — "이메일 또는 비밀번호를 확인해주세요."' })
  @ApiForbiddenResponse({ description: 'AUTH_ACCOUNT_INACTIVE · AUTH_CSRF_INVALID' })
  @ApiTooManyRequestsResponse({ description: 'AUTH_RATE_LIMITED — "요청이 너무 많습니다. 잠시 후 다시 시도해주세요."' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { tokens, response } = await this.auth.login(dto, requestMeta(req));
    this.setSessionCookies(res, tokens);
    return response;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @RateLimit('refresh')
  @CsrfBoundToRefreshSession()
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '세션 갱신(Refresh Token Rotation)', description: 'remove_rt Cookie를 사용·교체하고 새 Access Token을 설정한다. 이미 사용된 Refresh Token이 다시 오면 세션 전체를 폐기한다.' })
  @ApiOkResponse({ description: '{ expiresAt }' })
  @ApiUnauthorizedResponse({ description: 'AUTH_REFRESH_INVALID · AUTH_REFRESH_REUSED · AUTH_SESSION_REVOKED' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const tokens = await this.sessions.rotate(refreshCookieOf(req), req.requestId);
      this.setSessionCookies(res, tokens);
      return { expiresAt: tokens.expiresAt.toISOString() };
    } catch (error) {
      this.resetToAnonymous(res);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @CsrfBoundToRefreshSession()
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '로그아웃(현재 세션)', description: '서버 세션과 Refresh Credential을 폐기하고 인증 Cookie를 삭제한다. 이미 로그아웃된 상태여도 200.' })
  @ApiOkResponse({ description: '{ revoked: boolean }' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const sessionId = req.auth?.sessionId ?? (await this.sessions.sessionIdForRefreshToken(refreshCookieOf(req)));
    const result = await this.auth.logout(sessionId, requestMeta(req));
    this.resetToAnonymous(res);
    return result;
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(AUTH_COOKIE.access)
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '모든 기기에서 로그아웃', description: '현재 사용자의 모든 세션을 폐기한다(다른 사용자 세션에는 영향 없음).' })
  @ApiUnauthorizedResponse({ description: 'AUTH_UNAUTHORIZED · AUTH_TOKEN_EXPIRED · AUTH_SESSION_REVOKED' })
  async logoutAll(@CurrentUser() ctx: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logoutAll(ctx, requestMeta(req));
    this.resetToAnonymous(res);
    return result;
  }

  @Get('me')
  @ApiCookieAuth(AUTH_COOKIE.access)
  @ApiOperation({ summary: '현재 로그인 사용자', description: '사용자·활성 Membership(기관·역할·프로필 ID)·전환 가능한 Membership. passwordHash·토큰은 포함하지 않는다.' })
  @ApiOkResponse({ description: 'AuthSessionResponse' })
  @ApiUnauthorizedResponse({ description: 'AUTH_UNAUTHORIZED · AUTH_TOKEN_EXPIRED(→ /auth/refresh 후 재시도) · AUTH_SESSION_REVOKED' })
  me(@CurrentUser() ctx: AuthContext) {
    return this.auth.me(ctx);
  }

  @Patch('password')
  @RateLimit('password')
  @ApiCookieAuth(AUTH_COOKIE.access)
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '비밀번호 변경', description: '현재 비밀번호 확인 후 변경하고 모든 세션(현재 포함)을 폐기한다. 다시 로그인해야 한다.' })
  @ApiOkResponse({ description: '{ reauthenticationRequired: true, revokedSessions }' })
  @ApiBadRequestResponse({ description: 'AUTH_INVALID_CREDENTIALS(현재 비밀번호 불일치) · VALIDATION_ERROR(정책)' })
  async changePassword(@CurrentUser() ctx: AuthContext, @Body() dto: ChangePasswordDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.changePassword(ctx, dto, requestMeta(req));
    this.resetToAnonymous(res);
    return result;
  }

  @Post('switch-organization')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(AUTH_COOKIE.access)
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '기관 전환', description: '본인 소유의 활성 Membership으로 세션 컨텍스트를 바꾸고 토큰을 교체한다. 이전 기관 컨텍스트의 Access Token은 즉시 거부된다.' })
  @ApiForbiddenResponse({ description: 'AUTH_ORGANIZATION_FORBIDDEN' })
  async switchOrganization(@CurrentUser() ctx: AuthContext, @Body() dto: SwitchOrganizationDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { tokens, response } = await this.auth.switchOrganization(ctx, dto.membershipId, requestMeta(req));
    this.setSessionCookies(res, tokens);
    return response;
  }

  @Get('sessions')
  @ApiTags('Sessions')
  @ApiCookieAuth(AUTH_COOKIE.access)
  @ApiOperation({ summary: '내 로그인 세션 목록', description: '기기·생성·최근 활동·만료·현재 세션 여부. 토큰·해시는 포함하지 않는다.' })
  sessionsList(@CurrentUser() ctx: AuthContext) {
    return this.auth.listSessions(ctx);
  }

  @Delete('sessions/:id')
  @ApiTags('Sessions')
  @ApiCookieAuth(AUTH_COOKIE.access)
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '세션 종료', description: '본인 세션만 종료할 수 있다. 다른 사용자의 세션 ID는 404.' })
  @ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND' })
  async revokeSession(@CurrentUser() ctx: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.revokeOwnSession(ctx, id, requestMeta(req));
    if (result.current) this.resetToAnonymous(res);
    return result;
  }

  @Public()
  @Post('invitations/preview')
  @HttpCode(HttpStatus.OK)
  @RateLimit('invitation')
  @ApiTags('Invitations')
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '초대 미리보기', description: '초대 토큰으로 기관명·이메일·기존 계정 여부를 확인한다(토큰은 URL 대신 본문으로 보내 로그에 남지 않게 한다).' })
  @ApiBadRequestResponse({ description: 'AUTH_INVITATION_INVALID' })
  previewInvitation(@Body() dto: InvitationTokenDto) {
    return this.invitations.preview(dto.token);
  }

  @Public()
  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  @RateLimit('invitation')
  @ApiTags('Invitations')
  @ApiHeader(CSRF_DOC)
  @ApiOperation({ summary: '초대 수락', description: '신규: name·password로 계정 생성 + 초대 역할(THERAPIST·PATIENT) Membership. PATIENT 초대는 예약된 환자 코드로 환자 프로필도 생성. 기존 계정: 초대 이메일의 계정으로 로그인한 상태에서만 연결(입력 이메일만으로 강제 연결 없음).' })
  @ApiBadRequestResponse({ description: 'AUTH_INVITATION_INVALID · VALIDATION_ERROR' })
  @ApiUnauthorizedResponse({ description: '기존 계정이 있는데 로그인하지 않음' })
  acceptInvitation(@Body() dto: AcceptInvitationDto, @Req() req: Request) {
    return this.invitations.accept(dto, req.auth, requestMeta(req));
  }
}
