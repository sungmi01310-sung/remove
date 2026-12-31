import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, IDEMPOTENCY_KEY_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { PageQueryDto } from '../knowledge/dto/knowledge.dto.js';
import { AgentAdminService } from './agent-admin.service.js';
import { AgentRunsService } from './agent-runs.service.js';
import { AgentTraceService } from './agent-trace.service.js';
import { CreateAgentRunDto, CreateAgentThreadDto, ListAgentThreadsDto, RequestAgentChangesDto, ReviewAgentDraftDto } from './dto/agent.dto.js';

const UUID = new ParseUUIDPipe({ version: undefined });
const IDEMPOTENCY = { name: IDEMPOTENCY_KEY_HEADER, required: false, description: '재시도 시 중복 작업 방지' };

/**
 * STEP 17 AI Copilot API(치료사 전용). 관리자와 환자는 접근할 수 없고, 다른 치료사·기관의 ID는 404로 답한다.
 * 결과는 기록 정리이며 진단·처방이 아니다. 환자에게 자동으로 공개하지 않는다.
 */
@ApiTags('AI Copilot')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('agent')
@Roles('THERAPIST')
export class AgentController {
  constructor(
    private readonly runs: AgentRunsService,
    private readonly traces: AgentTraceService,
  ) {}

  @Get('access')
  @ApiOperation({ summary: '기능 사용 여부' })
  access() {
    return this.runs.access();
  }

  @Post('threads')
  @ApiOperation({ summary: '대화 시작', description: '환자는 대화를 만들 때 한 번 정하며 바꿀 수 없다.' })
  createThread(@CurrentUser() ctx: AuthContext, @Body() dto: CreateAgentThreadDto, @RequestId() rid?: string) {
    return this.runs.createThread(ctx, dto, rid);
  }

  @Get('threads')
  @ApiOperation({ summary: '내 대화 목록(최근 실행 하나 포함)' })
  listThreads(@CurrentUser() ctx: AuthContext, @Query() q: ListAgentThreadsDto) {
    return this.runs.listThreads(ctx, q);
  }

  @Get('threads/:id')
  getThread(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.runs.getThread(ctx, id, rid);
  }

  @Delete('threads/:id')
  @ApiOperation({ summary: '대화 삭제', description: '진행 중 실행을 취소하고 숨긴다. 저장된 본문과 진행 상태는 정리 작업이 지운다.' })
  deleteThread(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.runs.deleteThread(ctx, id, rid);
  }

  @Post('runs')
  @HttpCode(202)
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: '업무 요청', description: '한 대화에서는 한 번에 하나만 진행한다. 검증이 끝난 결과만 제공한다(생성 중 글자를 보내지 않는다).' })
  createRun(@CurrentUser() ctx: AuthContext, @Body() dto: CreateAgentRunDto, @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined, @RequestId() rid = 'unknown') {
    return this.runs.createRun(ctx, dto, key, rid);
  }

  @Get('runs/:id')
  getRun(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.runs.getRun(ctx, id, rid);
  }

  @Get('runs/:id/status')
  @ApiOperation({ summary: '진행 상태(화면 폴링용)' })
  status(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.runs.getStatus(ctx, id, rid);
  }

  @Get('runs/:id/result')
  @ApiOperation({ summary: '확정된 결과', description: '볼 때마다 담당 관계·동의·근거의 지금 상태를 다시 확인한다.' })
  result(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.runs.result(ctx, id, rid);
  }

  @Get('runs/:id/trace')
  @ApiOperation({ summary: '실행 타임라인(실제 실행 기록, 모델의 내부 추론 아님)' })
  trace(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.traces.trace(ctx, id, rid);
  }

  @Post('runs/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.runs.cancel(ctx, id, rid);
  }

  @Get('runs/:id/review')
  @ApiOperation({ summary: '검토할 초안과 근거' })
  reviewRequest(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.runs.reviewRequest(ctx, id, rid);
  }

  @Post('runs/:id/review/approve')
  @HttpCode(202)
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: '승인', description: '화면에서 본 초안·근거가 지금과 같을 때만 확정한다. 환자에게 공개하거나 기록을 바꾸지 않는다.' })
  approve(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: ReviewAgentDraftDto, @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined, @RequestId() rid = 'unknown') {
    return this.runs.review(ctx, id, 'APPROVE', dto, key, rid);
  }

  @Post('runs/:id/review/request-changes')
  @HttpCode(202)
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: '수정 요청(최신 기록으로 새 초안 생성, 기존 초안은 보존)' })
  requestChanges(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: RequestAgentChangesDto, @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined, @RequestId() rid = 'unknown') {
    return this.runs.review(ctx, id, 'REQUEST_CHANGES', dto, key, rid);
  }

  @Post('runs/:id/review/reject')
  @HttpCode(200)
  @ApiOperation({ summary: '반려(다시 열 수 없음)' })
  reject(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: ReviewAgentDraftDto, @RequestId() rid = 'unknown') {
    return this.runs.review(ctx, id, 'REJECT', dto, undefined, rid);
  }
}

/** 관리자 운영 정보. 요청·초안·근거·환자 정보는 제공하지 않는다. */
@ApiTags('AI Copilot Admin')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('admin/agent')
@Roles('ADMIN')
export class AgentAdminController {
  constructor(private readonly svc: AgentAdminService) {}

  @Get('metrics')
  metrics(@CurrentUser() ctx: AuthContext) {
    return this.svc.metrics(ctx);
  }

  @Get('jobs')
  jobs(@CurrentUser() ctx: AuthContext, @Query() q: PageQueryDto) {
    return this.svc.listJobs(ctx, q);
  }

  @Get('health')
  health(@RequestId() rid = 'unknown') {
    return this.svc.health(rid);
  }
}
