import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ANALYZED_BODY_SIDES, AUTH_COOKIE, CSRF_HEADER, type AnalyzedBodySide, type ClassificationConfirmationDecision, type CreateClassificationConfirmationRequest } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { Trim } from '../common/validation/decorators.js';
import { ExerciseClassificationService } from './exercise-classification.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });
const DECISIONS = ['CONFIRMED_PREDICTION', 'MANUAL_SELECTION', 'REJECTED_PREDICTION'] as const;

export class ConfirmClassificationDto implements CreateClassificationConfirmationRequest {
  @ApiProperty({ enum: DECISIONS, description: '예측 수용·다른 운동 선택·예측 거부. 세션·수행 기록·재활 계획은 바뀌지 않는다' })
  @IsIn(DECISIONS)
  decision!: ClassificationConfirmationDecision;

  @ApiPropertyOptional({ description: '분석 정의가 있는 운동 버전(예측 거부 시 생략)' })
  @IsOptional()
  @IsUUID()
  exerciseTemplateId?: string;

  @ApiPropertyOptional({ enum: ANALYZED_BODY_SIDES, description: '측정할 쪽(모델은 측면을 검증하지 않음 — 치료사 선택)' })
  @IsOptional()
  @IsIn(ANALYZED_BODY_SIDES)
  analyzedBodySide?: AnalyzedBodySide;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ReviewClassificationDto {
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

/**
 * STEP 11 운동 종류 분류 결과·모델 정보.
 * 분류 작업 생성은 POST /analysis/jobs (analysisType=EXERCISE_CLASSIFICATION, 담당 치료사).
 * 모델 파일 다운로드·온라인 학습·모델 승격 API는 없다(승격은 개발 CLI + 정책 검사).
 */
@ApiTags('Exercise Classification')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: '없음·권한 없음·동의 철회·미공개를 구분하지 않음' })
@Controller()
export class ExerciseClassificationController {
  constructor(private readonly svc: ExerciseClassificationService) {}

  @Get('patients/me/exercise-classification-results')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 운동 분류 결과(치료사가 공개한 결과만)' })
  mine(@CurrentUser() ctx: AuthContext) {
    return this.svc.mine(ctx);
  }

  @Get('patients/:patientId/exercise-classification-results')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '담당 환자 운동 분류 결과 목록' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.svc.forPatient(ctx, patientId, rid);
  }

  @Get('exercise-classification-results/:resultId')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '분류 결과 상세(점수는 Softmax 출력 — 확률·의료적 확신도 아님, 확인·검토 이력 포함)' })
  get(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.get(ctx, id, rid);
  }

  @Get('exercise-classification-results/:resultId/windows')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: 'Window별 예측(시작·끝 시각, 품질, 예측 클래스·점수)' })
  windows(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.windows(ctx, id, rid);
  }

  @Post('exercise-classification-results/:resultId/confirmations')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '치료사 확인(예측 수용·다른 운동 선택·예측 거부) — 확인 결과는 STEP 10 분석 요청에 사용, 자동 변경 없음' })
  confirm(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @Body() dto: ConfirmClassificationDto, @RequestId() rid?: string) {
    return this.svc.confirm(ctx, id, dto, rid);
  }

  @Post('exercise-classification-results/:resultId/reviews')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '치료사 검토(이력 추가 — 모델 출력은 바뀌지 않음)' })
  review(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @Body() dto: ReviewClassificationDto, @RequestId() rid?: string) {
    return this.svc.review(ctx, id, dto.decision, dto.note ?? null, rid);
  }

  @Post('exercise-classification-results/:resultId/publications')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '환자 공개(최근 검토가 REVIEWED인 결과만, 409 CLASSIFICATION_REVIEW_REQUIRED)' })
  publish(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.publish(ctx, id, rid);
  }

  @Get('ai-models/evaluations')
  @Roles('ADMIN')
  @ApiOperation({ summary: '전체 AI 평가 결과 요약(STEP 20 결과 파일에서 생성, 개인정보 없음)' })
  evaluations(@RequestId() rid?: string) {
    return this.svc.evaluations(rid ?? 'evaluations');
  }

  @Get('ai-models/exercise-classification')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '운동 분류 모델 상태·레지스트리·평가 요약(개인정보·모델 파일 없음)' })
  models(@RequestId() rid?: string) {
    return this.svc.models(rid ?? 'models');
  }

  @Get('ai-models/exercise-classification/:version')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '모델 버전(또는 모델 ID) 메타데이터·평가 요약' })
  model(@Param('version') version: string, @RequestId() rid?: string) {
    return this.svc.model(version, rid ?? 'models');
  }

  @Get('ai-models/exercise-classification/:version/evaluation')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '모델 평가 요약(실험 비교·혼동 행렬·보정·Unknown 평가)' })
  async evaluation(@Param('version') version: string, @RequestId() rid?: string) {
    return (await this.svc.model(version, rid ?? 'models')).evaluation;
  }
}
