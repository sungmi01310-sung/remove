import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { ClinicalAssessmentsService } from './clinical-assessments.service.js';
import { CreateClinicalAssessmentDto, RevisionOnlyDto, UpdateClinicalAssessmentDto } from './dto/clinical-assessment.dto.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

/**
 * 치료사 평가 기록 API. 경로는 STEP 05의 측정 기록 API(/patients/:id/assessments)와의 호환을 위해
 * /clinical-assessments로 분리했다. ADMIN은 접근 불가(403).
 */
@ApiTags('Assessments')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND' })
@Controller()
export class ClinicalAssessmentsController {
  constructor(private readonly assessments: ClinicalAssessmentsService) {}

  @Get('patients/:patientId/clinical-assessments')
  @Roles('THERAPIST', 'PATIENT')
  @ApiOperation({ summary: '평가 기록 목록', description: '치료사: 전체(내부 메모 포함) · 환자: 공개·완료된 기록만(내부 메모 제외).' })
  list(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.assessments.list(ctx, patientId, rid);
  }

  @Post('patients/:patientId/clinical-assessments')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '평가 기록 작성(DRAFT)', description: '환자 자기보고와 치료사 관찰을 분리 저장. 자동 진단·판독 없음.' })
  create(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: CreateClinicalAssessmentDto, @RequestId() rid?: string) {
    return this.assessments.create(ctx, patientId, dto, rid);
  }

  @Get('clinical-assessments/:assessmentId')
  @Roles('THERAPIST', 'PATIENT')
  @ApiOperation({ summary: '평가 기록 상세' })
  get(@CurrentUser() ctx: AuthContext, @Param('assessmentId', UUID) id: string, @RequestId() rid?: string) {
    return this.assessments.get(ctx, id, rid);
  }

  @Patch('clinical-assessments/:assessmentId')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: 'DRAFT 평가 수정(작성자)', description: 'revision 불일치 409. 완료된 기록은 409 — 수정본(revise) 사용.' })
  update(@CurrentUser() ctx: AuthContext, @Param('assessmentId', UUID) id: string, @Body() dto: UpdateClinicalAssessmentDto, @RequestId() rid?: string) {
    return this.assessments.update(ctx, id, dto, rid);
  }

  @Post('clinical-assessments/:assessmentId/finalize')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '평가 완료', description: '완료 후 내용 변경 불가(DB 트리거). 수정본이면 원본을 SUPERSEDED로 전환.' })
  finalize(@CurrentUser() ctx: AuthContext, @Param('assessmentId', UUID) id: string, @Body() dto: RevisionOnlyDto, @RequestId() rid?: string) {
    return this.assessments.finalize(ctx, id, dto.revision, rid);
  }

  @Post('clinical-assessments/:assessmentId/revise')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '완료된 평가의 수정본 생성', description: '원본과 변경 이력을 보존(새 DRAFT, version+1).' })
  revise(@CurrentUser() ctx: AuthContext, @Param('assessmentId', UUID) id: string, @RequestId() rid?: string) {
    return this.assessments.revise(ctx, id, rid);
  }
}
