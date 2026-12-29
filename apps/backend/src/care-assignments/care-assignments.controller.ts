import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { CareAssignmentsService } from './care-assignments.service.js';
import { CreateCareAssignmentDto, EndCareAssignmentDto } from './dto/care-assignment.dto.js';

const UUID = new ParseUUIDPipe();

@ApiTags('Care Assignments')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class CareAssignmentsController {
  constructor(private readonly assignments: CareAssignmentsService) {}

  @Get('therapists')
  @Roles('ADMIN')
  @ApiOperation({ summary: '배정 가능한 치료사 목록(ADMIN)', description: '계정 상태와 활성 담당 환자 수. 임상 정보 없음.' })
  therapists(@CurrentUser() ctx: AuthContext) {
    return this.assignments.therapistOptions(ctx);
  }

  @Get('patients/:patientId/assignments')
  @Roles('ADMIN', 'THERAPIST')
  @ApiOperation({ summary: '담당 이력(종료 포함)', description: 'ADMIN: 같은 기관 · THERAPIST: 현재 담당 환자만.' })
  history(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.assignments.history(ctx, patientId, rid);
  }

  @Post('patients/:patientId/assignments')
  @Roles('ADMIN')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiConflictResponse({ description: 'CARE_ASSIGNMENT_EXISTS(이미 담당 중) · PATIENT_INACTIVE' })
  @ApiOperation({ summary: '담당 치료사 배정·변경(ADMIN)', description: 'replaceAssignmentId를 주면 기존 배정 종료와 신규 배정을 한 트랜잭션으로 처리.' })
  assign(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: CreateCareAssignmentDto, @RequestId() rid?: string) {
    return this.assignments.assign(ctx, patientId, dto, rid);
  }

  @Patch('patients/:patientId/assignments/:assignmentId/end')
  @Roles('ADMIN')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '담당 관계 종료(ADMIN)', description: '종료 시각 기록·이력 보존. 커밋 직후부터 해당 치료사의 임상 정보 접근 차단.' })
  end(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Param('assignmentId', UUID) id: string, @Body() dto: EndCareAssignmentDto, @RequestId() rid?: string) {
    return this.assignments.end(ctx, patientId, id, dto, rid);
  }
}
