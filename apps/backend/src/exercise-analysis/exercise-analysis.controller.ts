import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { ANALYZED_BODY_SIDES, AUTH_COOKIE, CSRF_HEADER, type AnalyzedBodySide, type ExerciseCaptureView } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { Trim } from '../common/validation/decorators.js';
import { ExerciseAnalysisService } from './exercise-analysis.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });
const REFERENCE_VIEWS = ['FRONT', 'LEFT_SIDE', 'RIGHT_SIDE'] as const;

export class ReviewExerciseResultDto {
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

export class CompareExerciseQuery {
  @ApiProperty()
  @IsUUID()
  currentId!: string;

  @ApiPropertyOptional({ description: '생략하면 같은 환자·운동·측면의 직전 결과' })
  @IsOptional()
  @IsUUID()
  previousId?: string;
}

export class DefinitionQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  exerciseTemplateId?: string;
}

export class ReferenceQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  definitionId?: string;
}

export class CreateExerciseDefinitionDto {
  @ApiProperty()
  @IsUUID()
  exerciseTemplateId!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '분석 정의 원문(ExerciseDefinitionConfig). 임계값은 공학 설정이며 thresholdSource는 THERAPIST_DEFINED_CONFIG여야 한다. 모르는 키는 거부한다.',
  })
  @IsObject()
  config!: Record<string, unknown>;
}

export class CreateExerciseReferenceDto {
  @ApiProperty()
  @IsUUID()
  definitionId!: string;

  @ApiProperty({ enum: ANALYZED_BODY_SIDES })
  @IsIn(ANALYZED_BODY_SIDES)
  bodySide!: AnalyzedBodySide;

  @ApiProperty({ enum: REFERENCE_VIEWS })
  @IsIn(REFERENCE_VIEWS)
  captureView!: ExerciseCaptureView;

  @ApiProperty({ minimum: 1, maximum: 1000 })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(1)
  @Max(1000)
  samplingIntervalMs!: number;

  @ApiProperty({ type: [Number], minItems: 2, maxItems: 2000, description: 'Primary Metric 각도 표본(0~180°)' })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2000)
  @IsNumber({ allowNaN: false, allowInfinity: false }, { each: true })
  samples!: number[];
}

/**
 * STEP 10 운동 동작 분석. ADMIN은 좌표·임상 결과에 접근할 수 없다(역할 가드 403). 환자는 공개된 본인 결과만.
 * 분석 작업 생성·상태 조회는 /analysis/jobs(analysisType=MOTION_ANALYSIS)를 사용한다.
 * 결과는 2D 영상 추정 좌표 기반 각도·반복 수치이며 진단·정상 판정·점수가 아니다.
 */
@ApiTags('Exercise Motion Analysis')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND (없음·권한 없음·미공개·동의 철회 구분 안 함)' })
@Controller()
export class ExerciseAnalysisController {
  constructor(private readonly svc: ExerciseAnalysisService) {}

  @Get('exercise-analysis/catalog')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '동작 분석을 지원하는 운동(운동·측면·촬영 방향 선택지)' })
  catalog(@CurrentUser() ctx: AuthContext) {
    return this.svc.catalog(ctx);
  }

  @Get('exercise-analysis/definitions')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '분석 정의 버전 목록(폐기된 버전 포함)' })
  definitions(@CurrentUser() ctx: AuthContext, @Query() q: DefinitionQuery) {
    return this.svc.listDefinitions(ctx, q.exerciseTemplateId);
  }

  @Get('exercise-analysis/definitions/:definitionId')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '분석 정의 상세' })
  definition(@CurrentUser() ctx: AuthContext, @Param('definitionId', UUID) id: string) {
    return this.svc.getDefinition(ctx, id);
  }

  @Post('exercise-analysis/definitions')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '분석 정의 새 버전(이전 사용 중 버전은 폐기 — 과거 결과는 당시 정의를 그대로 참조)' })
  createDefinition(@CurrentUser() ctx: AuthContext, @Body() dto: CreateExerciseDefinitionDto, @RequestId() rid?: string) {
    return this.svc.createDefinition(ctx, dto.exerciseTemplateId, dto.config, rid);
  }

  @Get('exercise-analysis/references')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '기준 동작 버전 목록(합성 기준은 TECHNICAL_DEMO_ONLY로 표시)' })
  references(@CurrentUser() ctx: AuthContext, @Query() q: ReferenceQuery) {
    return this.svc.listReferences(ctx, q.definitionId);
  }

  @Post('exercise-analysis/references')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '치료사 승인 기준 동작 새 버전(각도 표본 — 체크섬은 서버 계산)' })
  createReference(@CurrentUser() ctx: AuthContext, @Body() dto: CreateExerciseReferenceDto, @RequestId() rid?: string) {
    return this.svc.createReference(ctx, dto, rid);
  }

  @Post('exercise-analysis/references/:referenceId/retire')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '기준 동작 폐기(새 분석에서 사용 안 함)' })
  retireReference(@CurrentUser() ctx: AuthContext, @Param('referenceId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.retireReference(ctx, id, rid);
  }

  @Get('patients/me/exercise-analysis-results')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 운동 동작 분석 결과(치료사가 공개한 결과만)' })
  mine(@CurrentUser() ctx: AuthContext) {
    return this.svc.mine(ctx);
  }

  @Get('patients/:patientId/exercise-analysis-results')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '담당 환자 운동 동작 분석 결과 목록' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.svc.forPatient(ctx, patientId, rid);
  }

  @Get('exercise-analysis-results/compare')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '과거 결과와 비교', description: '조건이 다르면 NOT_COMPARABLE/COMPARISON_LIMITED와 사유. 차이는 수치 변화일 뿐 치료 효과·회복을 뜻하지 않는다.' })
  compare(@CurrentUser() ctx: AuthContext, @Query() q: CompareExerciseQuery, @RequestId() rid?: string) {
    return this.svc.compare(ctx, q.currentId, q.previousId, rid);
  }

  @Get('exercise-analysis-results/:resultId')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '결과 상세(요약·반복·템포·일관성·기준 비교·검토 이력 — 시계열 제외)' })
  get(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.get(ctx, id, rid);
  }

  @Get('exercise-analysis-results/:resultId/repetitions')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '반복 목록' })
  repetitions(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.repetitions(ctx, id, rid);
  }

  @Get('exercise-analysis-results/:resultId/time-series')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '각도·각속도 시계열(Object Storage — SHA-256 확인 후 반환)' })
  timeSeries(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.timeSeries(ctx, id, rid);
  }

  @Post('exercise-analysis-results/:resultId/review')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '치료사 검토(이력 추가 — 알고리즘 출력은 바꾸지 않음)' })
  review(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @Body() dto: ReviewExerciseResultDto, @RequestId() rid?: string) {
    return this.svc.review(ctx, id, dto.decision, dto.note ?? null, rid);
  }

  @Post('exercise-analysis-results/:resultId/publish')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '환자 공개(최근 검토가 REVIEWED인 결과만, 409 EXERCISE_REVIEW_REQUIRED)' })
  publish(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.publish(ctx, id, rid);
  }
}
