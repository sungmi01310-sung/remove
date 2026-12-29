import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { ListPatientsQuery, RegisterPatientDto, TimelineQuery, UpdatePatientDto, UpdatePatientStatusDto } from './dto/patient.dto.js';
import { PatientTimelineService } from './patient-timeline.service.js';
import { PatientsService } from './patients.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

/**
 * 환자 CRM API — PatientAccessPolicy의 적용 지점.
 * 고정 경로(patients/me, patients/invitations)는 ':patientId' 경로보다 먼저 선언한다.
 * STEP 05 호환: GET /patients/me(.id), GET /patients/:id(ADMIN 404), GET /patients/:id/assessments(측정 기록), GET /therapists/me/patients
 */
@ApiTags('Patients')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND (없음·다른 기관·비담당·권한 없음 — 존재 여부 비공개)' })
@Controller()
export class PatientsController {
  constructor(
    private readonly patients: PatientsService,
    private readonly timelines: PatientTimelineService,
    private readonly policy: PatientAccessPolicy,
  ) {}

  @Get('patients/me')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 환자 프로필 (PATIENT)' })
  me(@CurrentUser() ctx: AuthContext) {
    if (!ctx.patientId) throw AuthErrors.notFound();
    return this.patients.selfDetail(ctx, ctx.patientId);
  }

  @Get('patients')
  @Roles('THERAPIST', 'ADMIN')
  @ApiOperation({
    summary: '환자 목록(역할별 DTO)',
    description: 'THERAPIST: 활성 담당 환자만(PatientListEntry, 프로그램·최근 활동 포함). ADMIN: 기관 운영 목록(PatientOperationalEntry, 임상 정보 없음). PATIENT: 403. 검색·정렬·페이지네이션은 서버 처리(limit 최대 100).',
  })
  list(@CurrentUser() ctx: AuthContext, @Query() q: ListPatientsQuery) {
    return ctx.role === 'THERAPIST' ? this.patients.listForTherapist(ctx, q) : this.patients.listForAdmin(ctx, q) /* planStatus는 치료사 범위에서만 적용 */;
  }

  @Post('patients')
  @Roles('ADMIN')
  @CSRF
  @ApiOperation({
    summary: '환자 등록(일회성 초대)',
    description: '환자 코드·표시 이름을 예약한 초대를 만든다. 이메일만으로 기존 계정을 연결하지 않으며, 기존 계정은 본인 로그인 후 수락해야 한다. 이메일 발송은 미연동 — 개발 환경에서만 응답에 토큰 포함.',
  })
  register(@CurrentUser() ctx: AuthContext, @Body() dto: RegisterPatientDto, @RequestId() rid?: string) {
    return this.patients.register(ctx, dto, rid);
  }

  @Get('patients/invitations')
  @Roles('ADMIN')
  @ApiOperation({ summary: '대기 중인 환자 초대 목록(ADMIN)' })
  invitations(@CurrentUser() ctx: AuthContext) {
    return this.patients.pendingInvitations(ctx);
  }

  @Post('patients/invitations/:invitationId/revoke')
  @Roles('ADMIN')
  @CSRF
  @ApiOperation({ summary: '환자 초대 취소(ADMIN)' })
  revokeInvitation(@CurrentUser() ctx: AuthContext, @Param('invitationId', UUID) id: string, @RequestId() rid?: string) {
    return this.patients.revokeInvitation(ctx, id, rid);
  }

  @Get('patients/:patientId')
  @ApiOperation({
    summary: '환자 상세(역할별)',
    description: 'THERAPIST(담당): 평가·목표·활성 프로그램·활동 요약. PATIENT: 본인 공개 정보. ADMIN: 임상 상세는 404(STEP 05 정책·감사 로그 유지) — /operational을 사용.',
  })
  async detail(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    if (ctx.role === 'PATIENT') {
      await this.policy.assert(ctx, patientId, 'VIEW_OWN_RECORDS', rid);
      return this.patients.selfDetail(ctx, patientId);
    }
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', rid);
    return this.patients.clinicalDetail(ctx, patientId);
  }

  @Get('patients/:patientId/operational')
  @Roles('ADMIN')
  @ApiOperation({ summary: '환자 운영 정보(ADMIN 전용 최소 정보)', description: '코드·표시 이름·관리 상태·계정 상태·담당자·배정 이력 수. 평가·프로그램·자기보고·AI 기록 없음.' })
  async operational(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    await this.policy.assert(ctx, patientId, 'VIEW_OPERATIONAL', rid);
    return this.patients.operationalDetail(ctx, patientId);
  }

  @Patch('patients/:patientId')
  @Roles('ADMIN')
  @CSRF
  @ApiOperation({ summary: '환자 기본 정보 수정(ADMIN)', description: '표시 이름·환자 코드·출생연도만. 계정 정보(이름·비밀번호)는 /users/me·/auth API에서 본인만 변경.' })
  update(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: UpdatePatientDto, @RequestId() rid?: string) {
    return this.patients.update(ctx, patientId, dto, rid);
  }

  @Patch('patients/:patientId/status')
  @Roles('ADMIN')
  @CSRF
  @ApiOperation({ summary: '환자 관리 상태 변경(ADMIN)', description: 'ACTIVE·ON_HOLD·DISCHARGED·ARCHIVED. 진행 중 프로그램이 있으면 DISCHARGED/ARCHIVED 거부. ARCHIVED는 활성 담당 관계를 종료. 기록은 삭제하지 않는다.' })
  setStatus(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: UpdatePatientStatusDto, @RequestId() rid?: string) {
    return this.patients.setStatus(ctx, patientId, dto, rid);
  }

  @Get('patients/:patientId/timeline')
  @ApiOperation({ summary: '환자 활동 타임라인(역할별 범위)', description: '치료사: 전체 요약 · 환자: 공개된 기록과 본인 활동 · 관리자: 등록·배정·상태 변경만. 내부 메모·자기보고 원문은 포함하지 않는다.' })
  async timeline(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Query() q: TimelineQuery, @RequestId() rid?: string) {
    const action = ctx.role === 'ADMIN' ? 'VIEW_OPERATIONAL' : ctx.role === 'PATIENT' ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL';
    await this.policy.assert(ctx, patientId, action, rid);
    const scope = ctx.role === 'ADMIN' ? 'OPERATIONAL' : ctx.role === 'PATIENT' ? 'SELF' : 'CLINICAL';
    return this.timelines.timeline(ctx, patientId, scope, q);
  }

  @Get('patients/:patientId/assessments')
  @ApiTags('Authorization')
  @ApiOperation({ summary: '환자 측정(AI) 기록 메타데이터 목록 (STEP 05 호환)', description: 'canViewAnalysis 정책. 측정값 상세·해석 없음. 치료사 평가 기록은 /patients/:id/clinical-assessments.' })
  async measurements(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    await this.policy.assert(ctx, patientId, 'VIEW_ANALYSIS', rid);
    return this.patients.measurements(ctx, patientId);
  }

  @Get('therapists/me/patients')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '내 담당 환자 간단 목록 (STEP 05 호환)', description: '활성 CareAssignment가 있는 환자만. 검색·페이지네이션은 GET /patients.' })
  assigned(@CurrentUser() ctx: AuthContext) {
    return this.patients.assignedTo(ctx);
  }
}
