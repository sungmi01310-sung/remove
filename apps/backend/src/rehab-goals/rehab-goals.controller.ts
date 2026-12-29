import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { CreateRehabGoalDto, UpdateRehabGoalDto, UpdateRehabGoalStatusDto } from './dto/rehab-goal.dto.js';
import { RehabGoalsService } from './rehab-goals.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

@ApiTags('Rehabilitation Goals')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND' })
@Controller()
export class RehabGoalsController {
  constructor(private readonly goals: RehabGoalsService) {}

  @Get('patients/:patientId/goals')
  @Roles('THERAPIST', 'PATIENT')
  @ApiOperation({ summary: '재활 목표 목록', description: '환자는 공개(PATIENT_VISIBLE) 목표만.' })
  list(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.goals.list(ctx, patientId, rid);
  }

  @Post('patients/:patientId/goals')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '재활 목표 작성(담당 치료사)' })
  create(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: CreateRehabGoalDto, @RequestId() rid?: string) {
    return this.goals.create(ctx, patientId, dto, rid);
  }

  @Patch('rehab-goals/:goalId')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '재활 목표 수정(revision 필수)' })
  update(@CurrentUser() ctx: AuthContext, @Param('goalId', UUID) id: string, @Body() dto: UpdateRehabGoalDto, @RequestId() rid?: string) {
    return this.goals.update(ctx, id, dto, rid);
  }

  @Patch('rehab-goals/:goalId/status')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '재활 목표 상태 변경', description: '치료사 검토 값. 운동 횟수·이행률로 자동 판정하지 않는다.' })
  setStatus(@CurrentUser() ctx: AuthContext, @Param('goalId', UUID) id: string, @Body() dto: UpdateRehabGoalStatusDto, @RequestId() rid?: string) {
    return this.goals.setStatus(ctx, id, dto, rid);
  }
}
