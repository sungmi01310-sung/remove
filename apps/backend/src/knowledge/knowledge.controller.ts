import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, IDEMPOTENCY_KEY_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import {
  AskKnowledgeQuestionDto,
  CreateKnowledgeDocumentDto,
  CreateKnowledgeIndexDto,
  CreateKnowledgeVersionDto,
  ListKnowledgeDocumentsDto,
  PageQueryDto,
  PublishKnowledgeVersionDto,
  ReasonDto,
  SearchKnowledgeDto,
  SetKnowledgePermissionDto,
} from './dto/knowledge.dto.js';
import { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { KnowledgeAdminService } from './knowledge-admin.service.js';
import { KnowledgeDocumentsService } from './knowledge-documents.service.js';
import { KnowledgeQuestionsService } from './knowledge-questions.service.js';
import { KnowledgeSearchService } from './knowledge-search.service.js';

const UUID = new ParseUUIDPipe({ version: undefined });
const IDEMPOTENCY = { name: IDEMPOTENCY_KEY_HEADER, required: false, description: '재시도 시 중복 작업 방지' };

/**
 * STEP 16 지식 문서·검색·질문 API(치료사 전용). 환자와 관리자는 접근할 수 없다.
 * 기관 범위는 로그인 정보로 정한다. 다른 기관·없는 ID는 모두 404로 답한다.
 */
@ApiTags('Knowledge')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('knowledge')
@Roles('THERAPIST')
export class KnowledgeController {
  constructor(
    private readonly access: KnowledgeAccessPolicy,
    private readonly documents: KnowledgeDocumentsService,
    private readonly searching: KnowledgeSearchService,
    private readonly questions: KnowledgeQuestionsService,
  ) {}

  @Get('access')
  @ApiOperation({ summary: '기능 사용 여부와 내 문서 관리 권한' })
  myAccess(@CurrentUser() ctx: AuthContext) {
    return this.access.view(ctx);
  }

  @Get('documents')
  @ApiOperation({ summary: '문서 목록', description: '미공개 문서는 우리 기관의 관리·공개 담당자에게만 보인다.' })
  list(@CurrentUser() ctx: AuthContext, @Query() q: ListKnowledgeDocumentsDto) {
    return this.documents.list(ctx, q);
  }

  @Post('documents')
  @ApiOperation({ summary: '문서 등록(첫 버전 포함)', description: 'RAG_DOCUMENT 용도로 올린 파일을 문서로 등록한다. 처리는 /knowledge/versions/:id/ingest로 따로 시작한다.' })
  create(@CurrentUser() ctx: AuthContext, @Body() dto: CreateKnowledgeDocumentDto, @RequestId() rid?: string) {
    return this.documents.create(ctx, dto, rid);
  }

  @Get('documents/:id')
  @ApiOperation({ summary: '문서 상세·버전·공개 이력' })
  get(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.documents.get(ctx, id, rid);
  }

  @Get('documents/:id/versions')
  async versions(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return (await this.documents.get(ctx, id, rid)).versions;
  }

  @Post('documents/:id/versions')
  @ApiOperation({ summary: '새 버전 등록(기존 공개 버전은 그대로 유지)' })
  createVersion(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: CreateKnowledgeVersionDto, @RequestId() rid?: string) {
    return this.documents.createVersion(ctx, id, dto, rid);
  }

  @Post('versions/:id/ingest')
  @HttpCode(202)
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: '문서 처리 시작(본문 추출 → 조각 → 임베딩)' })
  ingest(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined, @RequestId() rid = 'unknown') {
    return this.documents.ingest(ctx, id, key, rid);
  }

  @Post('versions/:id/retry')
  @HttpCode(202)
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: '실패한 처리 다시 시도(저장된 임베딩은 이어서 사용)' })
  retry(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined, @RequestId() rid = 'unknown') {
    return this.documents.ingest(ctx, id, key, rid, true);
  }

  @Get('versions/:id/status')
  status(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.documents.versionStatus(ctx, id, rid);
  }

  @Get('versions/:id/chunks')
  @ApiOperation({ summary: '공개 전 검토용 추출 본문(관리·공개 담당자)' })
  chunks(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Query() q: PageQueryDto, @RequestId() rid?: string) {
    return this.documents.chunks(ctx, id, q, rid);
  }

  @Post('versions/:id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: '공개(이전 공개 버전은 SUPERSEDED)', description: '등록 권한과 별개인 공개 권한이 필요하다.' })
  publish(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: PublishKnowledgeVersionDto, @RequestId() rid?: string) {
    return this.documents.publish(ctx, id, dto, rid);
  }

  @Post('versions/:id/revoke')
  @HttpCode(200)
  @ApiOperation({ summary: '철회(검색·인용 즉시 차단)' })
  revoke(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: ReasonDto, @RequestId() rid?: string) {
    return this.documents.revoke(ctx, id, dto.reason, rid);
  }

  @Delete('versions/:id')
  @ApiOperation({ summary: '삭제(본문·벡터 제거, 원본 파일은 정리 배치가 삭제). 백업 사본까지 즉시 지워지는 것은 아니다.' })
  remove(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: ReasonDto, @RequestId() rid?: string) {
    return this.documents.remove(ctx, id, dto.reason, rid);
  }

  @Post('search')
  @HttpCode(200)
  @ApiOperation({ summary: '문서 검색', description: '우리 기관의 공개 문서와 공용 문서만 SQL 단계에서 검색한다.' })
  search(@CurrentUser() ctx: AuthContext, @Body() dto: SearchKnowledgeDto, @RequestId() rid = 'unknown') {
    return this.searching.search(ctx, dto, rid);
  }

  @Post('questions')
  @HttpCode(202)
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: '근거 기반 답변 요청', description: '서버 검증이 끝난 답변만 제공한다(생성 중 글자를 보내지 않는다).' })
  ask(@CurrentUser() ctx: AuthContext, @Body() dto: AskKnowledgeQuestionDto, @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined, @RequestId() rid = 'unknown') {
    return this.questions.ask(ctx, dto, key, rid);
  }

  @Get('questions/:id/status')
  questionStatus(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.questions.status(ctx, id, rid);
  }

  @Get('questions/:id/result')
  @ApiOperation({ summary: '답변(본인이 한 질문만)', description: '볼 때마다 근거 문서의 공개 상태를 다시 확인한다.' })
  questionResult(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.questions.result(ctx, id, rid);
  }

  @Get('citations/:id')
  @ApiOperation({ summary: '인용 원문' })
  citation(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.questions.citation(ctx, id, rid);
  }
}

/** 관리자 운영 정보·권한·색인. 문서 본문·제목, 질문, 답변은 제공하지 않는다. */
@ApiTags('Knowledge Admin')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('admin/knowledge')
@Roles('ADMIN')
export class KnowledgeAdminController {
  constructor(private readonly svc: KnowledgeAdminService) {}

  @Get('metrics')
  metrics(@CurrentUser() ctx: AuthContext) {
    return this.svc.metrics(ctx);
  }

  @Get('jobs')
  jobs(@CurrentUser() ctx: AuthContext, @Query() q: PageQueryDto) {
    return this.svc.listJobs(ctx, q);
  }

  @Get('models')
  models(@RequestId() rid = 'unknown') {
    return this.svc.models(rid);
  }

  @Get('permissions')
  permissions(@CurrentUser() ctx: AuthContext) {
    return this.svc.permissions(ctx);
  }

  @Put('permissions/:membershipId')
  @ApiOperation({ summary: '치료사의 문서 관리·공개 권한(공용 문서 공개 권한은 운영 스크립트로만)' })
  setPermission(@CurrentUser() ctx: AuthContext, @Param('membershipId', UUID) id: string, @Body() dto: SetKnowledgePermissionDto, @RequestId() rid?: string) {
    return this.svc.setPermission(ctx, id, dto, rid);
  }

  @Get('indexes')
  indexes(@CurrentUser() ctx: AuthContext) {
    return this.svc.listIndexes(ctx);
  }

  @Post('indexes')
  @HttpCode(202)
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: '다른 임베딩 모델로 다시 색인(기존 검색은 계속 동작)' })
  rebuild(@CurrentUser() ctx: AuthContext, @Body() dto: CreateKnowledgeIndexDto, @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined, @RequestId() rid = 'unknown') {
    return this.svc.rebuild(ctx, dto.modelId, key, rid);
  }

  @Post('indexes/:id/activate')
  @HttpCode(200)
  @ApiOperation({ summary: '검색 모델 전환 또는 이전 모델로 되돌리기' })
  activate(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.activate(ctx, id, rid);
  }
}
