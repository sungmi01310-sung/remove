import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CsrfGuard } from './guards/csrf.guard.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { OrganizationGuard } from './guards/organization.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { AuthCookieService } from './services/auth-cookie.service.js';
import { CsrfService } from './services/csrf.service.js';
import { InvitationService } from './services/invitation.service.js';
import { PasswordService } from './services/password.service.js';
import { SessionService } from './services/session.service.js';
import { TokenService } from './services/token.service.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';

/**
 * 전역 Guard 실행 순서(등록 순서): JwtAuthGuard(기본 거부) → CsrfGuard(상태 변경 요청) → RolesGuard(@Roles).
 * OrganizationGuard는 :organizationId 경로가 있는 컨트롤러에 개별 적용한다.
 */
@Module({
  imports: [PassportModule, JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    SessionService,
    CsrfService,
    AuthCookieService,
    InvitationService,
    JwtStrategy,
    OrganizationGuard,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [SessionService, PasswordService, InvitationService, OrganizationGuard, AuthCookieService, CsrfService],
})
export class AuthModule {}
