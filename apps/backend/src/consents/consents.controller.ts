import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, Matches } from 'class-validator';
import { AUTH_COOKIE, CONSENT_TYPES, CSRF_HEADER, type ConsentType } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { ConsentsService } from './consents.service.js';

export class GrantConsentDto {
  @ApiProperty({ enum: CONSENT_TYPES })
  @IsIn(CONSENT_TYPES)
  consentType!: ConsentType;

  @ApiProperty({ example: 'demo-2026-12', description: '동의한 안내문 버전(프로토타입 문구)' })
  @Matches(/^[A-Za-z0-9._-]{1,40}$/)
  policyVersion!: string;
}

export class ConsentTypeParam {
  @IsIn(CONSENT_TYPES)
  consentType!: ConsentType;
}

@ApiTags('Patients')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class ConsentsController {
  constructor(private readonly consents: ConsentsService) {}

  @Get('patients/me/consents')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 기능별 동의 상태', description: '프로토타입용 동의 — 실제 법적 요건 충족을 의미하지 않음.' })
  mine(@CurrentUser() ctx: AuthContext) {
    return this.consents.mine(ctx);
  }

  @Post('patients/me/consents')
  @Roles('PATIENT')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '동의(재동의는 새 이력)' })
  grant(@CurrentUser() ctx: AuthContext, @Body() dto: GrantConsentDto, @RequestId() rid?: string) {
    return this.consents.grant(ctx, dto.consentType, dto.policyVersion, rid);
  }

  @Post('patients/me/consents/:consentType/revoke')
  @Roles('PATIENT')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '동의 철회', description: '철회 이후 해당 목적의 신규 수집을 차단한다(ConsentPolicy). 기존 데이터 처리 정책은 문서 참조.' })
  revoke(@CurrentUser() ctx: AuthContext, @Param() p: ConsentTypeParam, @RequestId() rid?: string) {
    return this.consents.revoke(ctx, p.consentType, rid);
  }

  @Get('patients/:patientId/consents')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 동의 상태(담당 치료사)' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', new ParseUUIDPipe()) patientId: string, @RequestId() rid?: string) {
    return this.consents.forPatient(ctx, patientId, rid);
  }
}
