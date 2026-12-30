import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { Trim } from '../common/validation/decorators.js';
import { GAIT_PAGE_LIMIT_MAX, GaitAnalysisService } from './gait-analysis.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

export class GaitListQuery {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: GAIT_PAGE_LIMIT_MAX, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(GAIT_PAGE_LIMIT_MAX)
  limit?: number;
}

export class ReviewGaitResultDto {
  @ApiProperty({ enum: ['REVIEWED', 'REJECTED'], description: '검토 완료는 임상적 유효성 인증이 아니다' })
  @IsIn(['REVIEWED', 'REJECTED'])
  decision!: 'REVIEWED' | 'REJECTED';

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class CompareGaitQuery {
  @ApiProperty()
  @IsUUID()
  currentId!: string;

  @ApiPropertyOptional({ description: '생략하면 같은 환자의 직전 보행 결과' })
  @IsOptional()
  @IsUUID()
  previousId?: string;
}

/**
 * STEP 12 보행 분석 결과 API. 분석 요청은 기존 POST /ai-jobs(analysisType=GAIT_ANALYSIS, motionSessionId)를 쓴다.
 * 모든 수치는 단일 카메라 영상 기반 추정값이며 진단·낙상 위험·정상 판정이 아니다.
 */
@ApiTags('Gait Analysis')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class GaitAnalysisController {
  constructor(private readonly svc: GaitAnalysisService) {}

  @Get('patients/me/gait-results')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 보행 분석 결과(치료사가 공개한 결과만)' })
  mine(@CurrentUser() ctx: AuthContext, @Query() q: GaitListQuery) {
    return this.svc.mine(ctx, q.page ?? 1, q.limit ?? 20);
  }

  @Get('patients/:patientId/gait-results')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '담당 환자 보행 분석 결과 목록(페이지)' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Query() q: GaitListQuery, @RequestId() rid?: string) {
    return this.svc.forPatient(ctx, patientId, q.page ?? 1, q.limit ?? 20, rid);
  }

  @Get('gait-results/compare')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '이전 보행 결과와 비교', description: '조건이 다르면 NOT_COMPARABLE/COMPARISON_LIMITED와 사유. 차이는 수치 변화일 뿐 회복·악화·치료 효과를 뜻하지 않는다.' })
  compare(@CurrentUser() ctx: AuthContext, @Query() q: CompareGaitQuery, @RequestId() rid?: string) {
    return this.svc.compare(ctx, q.currentId, q.previousId, rid);
  }

  @Get('gait-results/:resultId')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '보행 분석 결과 상세(요약·이벤트·주기·좌우 비교·품질·검토 이력 — 시계열 제외)' })
  get(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.get(ctx, id, rid);
  }

  @Get('gait-results/:resultId/events')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '보행 이벤트(INITIAL_CONTACT_PROXY·FOOT_OFF_PROXY — 확정·거부 후보와 사유)' })
  events(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.events(ctx, id, rid);
  }

  @Get('gait-results/:resultId/cycles')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '보행 주기(COMPLETE·PARTIAL·INTERRUPTED·LIMITED, Stance/Swing Proxy)' })
  cycles(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.cycles(ctx, id, rid);
  }

  @Get('gait-results/:resultId/waveforms')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '시간 정규화 Waveform(0~100%, 101점, 지점별 유효 Cycle 수)' })
  waveforms(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.waveforms(ctx, id, rid);
  }

  @Get('gait-results/:resultId/time-series')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '발 위치·관절 각도 시계열(Object Storage — SHA-256 확인 후 반환)' })
  timeSeries(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.timeSeries(ctx, id, rid);
  }

  @Post('gait-results/:resultId/reviews')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '치료사 검토(이력 추가 — 알고리즘 출력은 바꾸지 않음)' })
  review(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @Body() dto: ReviewGaitResultDto, @RequestId() rid?: string) {
    return this.svc.review(ctx, id, dto.decision, dto.note ?? null, rid);
  }

  @Post('gait-results/:resultId/publications')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '환자 공개(최근 검토가 REVIEWED인 결과만, 409 GAIT_REVIEW_REQUIRED)' })
  publish(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.publish(ctx, id, rid);
  }
}
