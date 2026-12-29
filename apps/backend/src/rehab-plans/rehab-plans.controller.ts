import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import {
  AddPlanExerciseDto,
  CreatePlanFromTemplateDto,
  CreateRehabPlanDto,
  PlanTransitionDto,
  RemovePlanExerciseQuery,
  ReorderPlanExercisesDto,
  UpdatePlanExerciseDto,
  UpdateRehabPlanDto,
} from './dto/rehab-plan.dto.js';
import { RehabPlansService } from './rehab-plans.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

/**
 * 재활 프로그램 API. 작성·변경은 담당 치료사(THERAPIST + 활성 담당 관계)만, 환자는 본인 계획 조회만.
 * ADMIN은 의료적 프로그램을 작성·승인하지 않으며 조회도 거부된다(403/404).
 * 'patients/me/...' 경로는 ':patientId' 경로보다 먼저 선언해야 한다(같은 컨트롤러 안에서 순서 보장).
 */
@ApiTags('Rehabilitation Plans')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND (없음·다른 기관·비담당·권한 없음)' })
@Controller()
export class RehabPlansController {
  constructor(private readonly plans: RehabPlansService) {}

  @Get('patients/me/rehab-plans')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 재활 프로그램(PATIENT)', description: '활성·일시중지·종료된 계획. 작성 중(DRAFT) 계획은 보이지 않는다. 조회 전용.' })
  mine(@CurrentUser() ctx: AuthContext) {
    return this.plans.listMine(ctx);
  }

  @Get('patients/:patientId/rehab-plans')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자의 재활 프로그램 목록(담당 치료사)' })
  list(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.plans.listForPatient(ctx, patientId, rid);
  }

  @Post('patients/:patientId/rehab-plans')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '재활 프로그램 생성(DRAFT)', description: '운동 항목은 발행된 운동 버전만. 수치는 치료사 입력값(예시 값은 API 검증용 가상 데이터).' })
  create(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: CreateRehabPlanDto, @RequestId() rid?: string) {
    return this.plans.create(ctx, patientId, dto, rid);
  }

  @Post('patients/:patientId/rehab-plans/from-template')
  @Roles('THERAPIST')
  @CSRF
  @ApiTags('Rehabilitation Templates')
  @ApiOperation({ summary: '템플릿으로 프로그램 초안 생성', description: '항목을 복사한 DRAFT를 만든다. 자동 활성화·자동 적용 없음 — 치료사가 검토·수정 후 활성화.' })
  fromTemplate(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: CreatePlanFromTemplateDto, @RequestId() rid?: string) {
    return this.plans.createFromTemplate(ctx, patientId, dto, rid);
  }

  @Get('rehab-plans/:planId')
  @Roles('THERAPIST', 'PATIENT')
  @ApiOperation({ summary: '재활 프로그램 상세', description: 'allowedTransitions는 현재 상태에서 허용되는 전환(서버가 다시 검증).' })
  detail(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @RequestId() rid?: string) {
    return this.plans.detail(ctx, planId, rid);
  }

  @Patch('rehab-plans/:planId')
  @Roles('THERAPIST')
  @CSRF
  @ApiConflictResponse({ description: 'REHAB_PLAN_VERSION_CONFLICT(revision 불일치) · REHAB_PLAN_INVALID_TRANSITION(종료된 계획)' })
  @ApiOperation({ summary: '재활 프로그램 수정', description: 'revision 필수(낙관적 잠금). ACTIVE/PAUSED 계획은 changeReason 필수이며 새 버전 생성 + 미래 미수행 일정만 갱신.' })
  update(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: UpdateRehabPlanDto, @RequestId() rid?: string) {
    return this.plans.update(ctx, planId, dto, rid);
  }

  @Post('rehab-plans/:planId/activate')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '프로그램 활성화(DRAFT→ACTIVE)', description: '환자 ACTIVE·담당 관계·기간·운동 항목·발행 버전·일정 존재를 검증하고, v1 스냅샷·일정 생성·감사 로그를 한 트랜잭션으로 처리.' })
  activate(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: PlanTransitionDto, @RequestId() rid?: string) {
    return this.plans.transition(ctx, planId, 'activate', dto, rid);
  }

  @Post('rehab-plans/:planId/pause')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '일시 중지(ACTIVE→PAUSED)', description: '오늘 이후 미수행 일정을 취소(PLAN_PAUSED). 수행 이력은 보존.' })
  pause(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: PlanTransitionDto, @RequestId() rid?: string) {
    return this.plans.transition(ctx, planId, 'pause', dto, rid);
  }

  @Post('rehab-plans/:planId/resume')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '재개(PAUSED→ACTIVE)', description: '최신 버전으로 오늘 이후 일정을 다시 맞춘다.' })
  resume(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: PlanTransitionDto, @RequestId() rid?: string) {
    return this.plans.transition(ctx, planId, 'resume', dto, rid);
  }

  @Post('rehab-plans/:planId/complete')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '프로그램 종료(완료)', description: '종료 상태 — 다시 활성화할 수 없다. 목표 달성 판정과 별개.' })
  complete(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: PlanTransitionDto, @RequestId() rid?: string) {
    return this.plans.transition(ctx, planId, 'complete', dto, rid);
  }

  @Post('rehab-plans/:planId/cancel')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '프로그램 취소', description: '종료 상태. 오늘 이후 미수행 일정 취소.' })
  cancel(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: PlanTransitionDto, @RequestId() rid?: string) {
    return this.plans.transition(ctx, planId, 'cancel', dto, rid);
  }

  @Get('rehab-plans/:planId/versions')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '프로그램 변경 이력(버전 스냅샷)' })
  versions(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @RequestId() rid?: string) {
    return this.plans.listVersions(ctx, planId, rid);
  }

  @Post('rehab-plans/:planId/exercises')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '운동 항목 추가' })
  addItem(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: AddPlanExerciseDto, @RequestId() rid?: string) {
    return this.plans.addItem(ctx, planId, dto.revision, dto.changeReason, dto.exercise, rid);
  }

  @Patch('rehab-plans/:planId/exercises/reorder')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '운동 항목 순서 변경', description: '현재 항목 ID 전체를 새 순서로 전달.' })
  reorder(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Body() dto: ReorderPlanExercisesDto, @RequestId() rid?: string) {
    return this.plans.reorder(ctx, planId, dto.itemIds, dto.revision, dto.changeReason, rid);
  }

  @Patch('rehab-plans/:planId/exercises/:itemId')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '운동 항목 목표·일정 수정' })
  updateItem(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Param('itemId', UUID) itemId: string, @Body() dto: UpdatePlanExerciseDto, @RequestId() rid?: string) {
    return this.plans.updateItem(ctx, planId, itemId, dto.revision, dto.changeReason, dto.changes, rid);
  }

  @Delete('rehab-plans/:planId/exercises/:itemId')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '현재 계획에서 운동 항목 제거', description: '과거 버전·수행 기록은 삭제하지 않는다(수행 기록이 있으면 removedAt만 기록).' })
  removeItem(@CurrentUser() ctx: AuthContext, @Param('planId', UUID) planId: string, @Param('itemId', UUID) itemId: string, @Query() q: RemovePlanExerciseQuery, @RequestId() rid?: string) {
    return this.plans.removeItem(ctx, planId, itemId, q.revision, q.changeReason, rid);
  }
}
