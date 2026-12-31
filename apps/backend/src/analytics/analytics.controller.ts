import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { AnalyticsAdminService } from './analytics-admin.service.js';
import { AnalyticsCompareQuery, AnalyticsMeasurementQuery, AnalyticsMetricQuery, AnalyticsPeriodQuery, AnalyticsTimelineQuery, MyMetricsQuery } from './analytics.dto.js';
import { AnalyticsService } from './analytics.service.js';

const UUID = new ParseUUIDPipe();
const Patient = () => Param('patientId', UUID);

@ApiTags('Analytics')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('analytics/therapist/overview')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '담당 환자 기록 통계', description: '활성 담당 환자만 센다. 측정은 촬영 세션 기준이며 다시 분석해도 한 번만 센다.' })
  overview(@CurrentUser() ctx: AuthContext, @Query() q: AnalyticsPeriodQuery) {
    return this.analytics.therapistOverview(ctx, q);
  }

  // 'me' 경로는 :patientId 경로보다 먼저 등록한다
  @Get('patients/me/analytics/overview')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 기록 통계', description: '치료사가 공개한 결과와 본인 운동 기록만 담는다.' })
  mine(@CurrentUser() ctx: AuthContext, @Query() q: AnalyticsPeriodQuery) {
    return this.analytics.myOverview(ctx, q);
  }
  @Get('patients/me/analytics/metrics')
  @Roles('PATIENT')
  @ApiOperation({ summary: '공개된 내 측정값의 변화' })
  myMetrics(@CurrentUser() ctx: AuthContext, @Query() q: MyMetricsQuery) {
    return this.analytics.myMeasurements(ctx, q.source, q);
  }
  @Get('patients/me/analytics/exercise')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 운동 수행 통계' })
  myExercise(@CurrentUser() ctx: AuthContext, @Query() q: AnalyticsPeriodQuery) {
    return this.analytics.myExercise(ctx, q);
  }

  @Get('patients/:patientId/analytics/overview')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 기록 요약(담당 치료사)' })
  patient(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsPeriodQuery, @RequestId() rid?: string) {
    return this.analytics.patientOverview(ctx, id, q, rid);
  }
  @Get('patients/:patientId/analytics/posture')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '자세 측정값의 변화', description: '촬영 방향·촬영 규칙·분석 주 버전이 다른 기록은 섞지 않는다.' })
  posture(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsMeasurementQuery, @RequestId() rid?: string) {
    return this.analytics.measurements(ctx, id, 'POSTURE', q, rid);
  }
  @Get('patients/:patientId/analytics/motion')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '운동 동작 분석값의 변화', description: '영상에서 추정한 각도이며 임상 관절가동범위(ROM)가 아니다. 실시간 잠정 결과와 실험용 분류는 따로 센다.' })
  motion(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsMeasurementQuery, @RequestId() rid?: string) {
    return this.analytics.measurements(ctx, id, 'MOTION', q, rid);
  }
  @Get('patients/:patientId/analytics/gait')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '보행 분석값의 변화', description: '추정한 걸음 시점으로 계산한다. 거리·속도와 정상 기준은 없다.' })
  gait(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsMeasurementQuery, @RequestId() rid?: string) {
    return this.analytics.measurements(ctx, id, 'GAIT', q, rid);
  }
  @Get('patients/:patientId/analytics/exercise')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '운동 수행 통계', description: '이행률 = 완료한 일정 / 평가 대상 일정. 앞으로의 일정과 취소한 일정은 빼고, 대상이 없으면 null이다.' })
  exercise(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsPeriodQuery, @RequestId() rid?: string) {
    return this.analytics.exercise(ctx, id, q, rid);
  }
  @Get('patients/:patientId/analytics/consultations')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '상담·치료 일지 현황', description: '승인한 일지만 확정으로 센다. 본문은 돌려주지 않는다.' })
  consultations(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsPeriodQuery, @RequestId() rid?: string) {
    return this.analytics.consultations(ctx, id, q, rid);
  }
  @Get('patients/:patientId/analytics/agent-results')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '내 Copilot 요청 현황', description: '본인이 요청한 실행만. 검토 대기는 승인과 따로 센다.' })
  agent(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsPeriodQuery, @RequestId() rid?: string) {
    return this.analytics.agentResults(ctx, id, q, rid);
  }
  @Get('patients/:patientId/analytics/data-quality')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '측정 데이터 품질', description: '품질 상태별 세션 수와 값을 만들지 못한 지표. 종합 점수는 없다.' })
  quality(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsPeriodQuery, @RequestId() rid?: string) {
    return this.analytics.dataQuality(ctx, id, q, rid);
  }
  @Get('patients/:patientId/analytics/timeline')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '통합 기록 타임라인', description: '일어난 시각 순. nextCursor로 이어서 읽는다.' })
  timeline(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsTimelineQuery, @RequestId() rid?: string) {
    return this.analytics.timeline(ctx, id, q, rid);
  }
  @Get('patients/:patientId/analytics/metrics/:metricId')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '지표 하나의 일·주·월별 변화' })
  metric(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Param('metricId') metricId: string, @Query() q: AnalyticsMetricQuery, @RequestId() rid?: string) {
    return this.analytics.metric(ctx, id, metricId, q, rid);
  }
  @Get('patients/:patientId/analytics/compare')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '같은 길이의 앞 기간과 비교', description: '산술 차이만 계산한다. 비교할 수 없으면 이유 코드를 돌려준다.' })
  compare(@CurrentUser() ctx: AuthContext, @Patient() id: string, @Query() q: AnalyticsCompareQuery, @RequestId() rid?: string) {
    return this.analytics.compare(ctx, id, q.metricId, q, rid);
  }
}

@ApiTags('Admin Analytics')
@ApiCookieAuth(AUTH_COOKIE.access)
@Roles('ADMIN')
@Controller('admin/analytics')
export class AnalyticsAdminController {
  constructor(private readonly admin: AnalyticsAdminService) {}

  @Get('operations')
  @ApiOperation({ summary: 'AI 작업 운영 통계', description: '우리 기관의 작업 건수·실패율·처리 시간. 환자와 치료사를 구분하지 않는다.' })
  operations(@CurrentUser() ctx: AuthContext, @Query() q: AnalyticsPeriodQuery) {
    return this.admin.operations(ctx, q);
  }
  @Get('ai-jobs')
  @ApiOperation({ summary: 'AI 작업 종류별 통계' })
  jobs(@CurrentUser() ctx: AuthContext, @Query() q: AnalyticsPeriodQuery) {
    return this.admin.aiJobs(ctx, q);
  }
  @Get('model-status')
  @ApiOperation({ summary: '실제로 쓰인 분석 엔진과 언어 모델' })
  models(@CurrentUser() ctx: AuthContext, @Query() q: AnalyticsPeriodQuery) {
    return this.admin.modelStatus(ctx, q);
  }
}
