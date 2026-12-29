import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationGuard } from '../auth/guards/organization.guard.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { DateRangeQuery } from '../exercise-schedules/exercise-schedules.controller.js';
import { ProgressService } from './progress.service.js';

const UUID = new ParseUUIDPipe();

@ApiTags('Rehabilitation Progress')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class ProgressController {
  constructor(private readonly progress: ProgressService) {}

  @Get('patients/me/progress')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 운동 이행 현황', description: '기본 최근 30일. completionRate = 완료 일정 / 평가 대상 일정 × 100. 분모 0이면 null(INSUFFICIENT_DATA). 의학적 회복률 아님.' })
  mine(@CurrentUser() ctx: AuthContext, @Query() q: DateRangeQuery) {
    return this.progress.myProgress(ctx, q);
  }

  @Get('patients/:patientId/progress')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 운동 이행 현황(담당 치료사)' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Query() q: DateRangeQuery, @RequestId() rid?: string) {
    return this.progress.patientProgress(ctx, patientId, q, rid);
  }

  @Get('therapists/me/dashboard')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '치료사 대시보드', description: '활성 담당 환자 범위로만 집계.' })
  dashboard(@CurrentUser() ctx: AuthContext) {
    return this.progress.therapistDashboard(ctx);
  }

  @Get('organizations/:organizationId/operational-summary')
  @Roles('ADMIN')
  @UseGuards(OrganizationGuard)
  @ApiOperation({ summary: '기관 운영 요약(ADMIN)', description: '환자 상태별 수·활성 치료사·배정 현황·대기 초대. 임상 기록·이행률 없음.' })
  operational(@Param('organizationId', UUID) _id: string, @CurrentUser() ctx: AuthContext) {
    return this.progress.operationalSummary(ctx);
  }
}
