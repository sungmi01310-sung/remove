import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiAcceptedResponse, ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, IDEMPOTENCY_KEY_HEADER, type AiCapabilitiesView, type AnalysisJobAccepted, type AnalysisJobView, type AnalysisResultView } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { AiCapabilitiesService } from './ai-capabilities.service.js';
import { AiJobsService } from './ai-jobs.service.js';
import { CreateAnalysisJobDto, CreatePipelineCheckDto, CreatePoseEstimationDto, ListAiJobsQueryDto } from './dto/ai-job.dto.js';

const IDEMPOTENCY_HEADER_DOC = {
  name: IDEMPOTENCY_KEY_HEADER,
  required: false,
  description: '재시도 시 중복 작업 방지(영문·숫자·-_ 8~100자). 같은 키 + 같은 입력 → 기존 작업 반환, 다른 입력 → 409',
};

@ApiTags('AI Jobs')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class AiJobsController {
  constructor(
    private readonly jobs: AiJobsService,
    private readonly capabilities: AiCapabilitiesService,
  ) {}

  @Post('analysis/jobs')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles('THERAPIST')
  @ApiHeader(IDEMPOTENCY_HEADER_DOC)
  @ApiOperation({
    summary: '환자 분석 작업 요청',
    description: '담당 치료사 + 환자 동의 확인 후 작업을 만든다. STEP 07에는 환자 데이터 분석 엔진이 없으므로 확인 후 AI_ENGINE_UNAVAILABLE(422).',
  })
  async create(
    @CurrentUser() ctx: AuthContext,
    @Body() dto: CreateAnalysisJobDto,
    @Headers(IDEMPOTENCY_KEY_HEADER) idempotencyKey: string | undefined,
    @RequestId() rid = 'unknown',
  ): Promise<AnalysisJobAccepted> {
    return this.jobs.createPatientJob(ctx, dto, idempotencyKey, rid);
  }

  @Get('analysis/jobs')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '내가 요청한 최근 작업 목록' })
  async listMine(@CurrentUser() ctx: AuthContext, @Query() q: ListAiJobsQueryDto): Promise<AnalysisJobView[]> {
    return this.jobs.listMine(ctx, q.limit ?? 20);
  }

  @Get('analysis/jobs/:jobId')
  @ApiOperation({ summary: '작업 상태(폴링용)', description: '종료 상태(SUCCEEDED/FAILED/CANCELLED)가 되면 폴링을 멈춘다. 권한 없음·다른 기관은 404.' })
  async get(@CurrentUser() ctx: AuthContext, @Param('jobId', new ParseUUIDPipe()) jobId: string, @RequestId() rid?: string): Promise<AnalysisJobView> {
    return this.jobs.get(ctx, jobId, rid);
  }

  @Get('analysis/jobs/:jobId/result')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '작업 결과', description: 'SUCCEEDED 이전에는 AI_RESULT_NOT_READY(409). PIPELINE_CHECK 결과는 resultSource=SYNTHETIC_TEST(임상 결과 아님).' })
  async result(@CurrentUser() ctx: AuthContext, @Param('jobId', new ParseUUIDPipe()) jobId: string, @RequestId() rid?: string): Promise<AnalysisResultView> {
    return this.jobs.getResult(ctx, jobId, rid);
  }

  @Post('analysis/jobs/:jobId/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '작업 취소', description: '대기 중이면 즉시 CANCELLED, 실행 중이면 CANCEL_REQUESTED(Worker가 중단·결과 폐기). 종료된 작업은 409.' })
  async cancel(@CurrentUser() ctx: AuthContext, @Param('jobId', new ParseUUIDPipe()) jobId: string, @RequestId() rid?: string): Promise<AnalysisJobView> {
    return this.jobs.cancel(ctx, jobId, rid);
  }

  @Get('ai/capabilities')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: 'AI 엔진 사용 가능 여부', description: 'FastAPI 내부 capabilities를 30초 캐시해 반환. 미구현 엔진은 available=false. AI 서버 장애 시 aiServer=UNAVAILABLE.' })
  async getCapabilities(@RequestId() rid = 'unknown'): Promise<AiCapabilitiesView> {
    return this.capabilities.get(rid);
  }
}

@ApiTags('AI Development')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('dev/ai')
export class DevPipelineController {
  constructor(private readonly jobs: AiJobsService) {}

  @Post('pipeline-check')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles('ADMIN', 'THERAPIST')
  @ApiHeader(IDEMPOTENCY_HEADER_DOC)
  @ApiAcceptedResponse({ description: '작업 생성(PENDING) — Worker가 Queue로 발행 후 FastAPI에서 실행' })
  @ApiOperation({
    summary: '파이프라인 연결 검증(개발·테스트 전용)',
    description: 'ENABLE_DEV_PIPELINE_CHECK=true인 비운영 환경에서만 동작(그 외 404 FEATURE_DISABLED). 합성 좌표의 결정적 기하 연산 — AI 모델 추론이 아니며 환자 데이터가 없다.',
  })
  async pipelineCheck(
    @CurrentUser() ctx: AuthContext,
    @Body() dto: CreatePipelineCheckDto,
    @Headers(IDEMPOTENCY_KEY_HEADER) idempotencyKey: string | undefined,
    @RequestId() rid = 'unknown',
  ): Promise<AnalysisJobAccepted> {
    return this.jobs.createPipelineCheck(ctx, dto, idempotencyKey, rid);
  }

  @Post('pose-estimation')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles('ADMIN', 'THERAPIST')
  @ApiHeader(IDEMPOTENCY_HEADER_DOC)
  @ApiAcceptedResponse({ description: '작업 생성(PENDING) — Worker → FastAPI MediaPipe(IMAGE 모드) 실행' })
  @ApiOperation({
    summary: '서버 Pose 모델 진단(개발·테스트 전용, STEP 08)',
    description:
      'AI_POSE_ENGINE_ENABLED=true인 비운영 환경에서만(그 외 404). 허가된 테스트 이미지(DIAGNOSTIC_TEST JPEG·PNG)만 입력 — 환자 데이터·실시간 카메라 프레임 경로가 아니다. 결과 출처는 SERVER_MODEL.',
  })
  async poseEstimation(
    @CurrentUser() ctx: AuthContext,
    @Body() dto: CreatePoseEstimationDto,
    @Headers(IDEMPOTENCY_KEY_HEADER) idempotencyKey: string | undefined,
    @RequestId() rid = 'unknown',
  ): Promise<AnalysisJobAccepted> {
    return this.jobs.createPoseEstimation(ctx, dto, idempotencyKey, rid);
  }

  @Get('pose-estimation/:jobId/result')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '서버 Pose 진단 결과(33개 관절 좌표·모델 정보)' })
  poseResult(@CurrentUser() ctx: AuthContext, @Param('jobId', new ParseUUIDPipe()) jobId: string, @RequestId() rid?: string) {
    return this.jobs.getPoseResult(ctx, jobId, rid);
  }
}
