import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { AbortSessionDto, RecordPerformanceDto, SessionListQuery, StartExerciseSessionDto } from './dto/exercise-session.dto.js';
import { ExerciseSessionsService } from './exercise-sessions.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

@ApiTags('Exercise Sessions')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND' })
@Controller()
export class ExerciseSessionsController {
  constructor(private readonly sessions: ExerciseSessionsService) {}

  @Get('patients/me/exercise-sessions')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 운동 수행 기록' })
  mine(@CurrentUser() ctx: AuthContext, @Query() q: SessionListQuery) {
    return this.sessions.mine(ctx, q);
  }

  @Get('patients/:patientId/exercise-sessions')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 운동 수행 기록(담당 치료사)', description: 'ADMIN은 임상 수행 세션에 접근할 수 없다.' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Query() q: SessionListQuery, @RequestId() rid?: string) {
    return this.sessions.forPatient(ctx, patientId, q, rid);
  }

  @Post('exercise-sessions/start')
  @Roles('PATIENT')
  @CSRF
  @ApiConflictResponse({ description: 'EXERCISE_SCHEDULE_NOT_AVAILABLE(오늘 아님·계획 비활성·이미 종료) · EXERCISE_DUPLICATE_REQUEST' })
  @ApiOperation({ summary: '운동 세션 시작(MANUAL)', description: '본인·오늘·활성 계획 일정만. clientRequestId 멱등 — 재전송/진행 중 세션은 기존 세션 반환. source는 지정할 수 없다.' })
  start(@CurrentUser() ctx: AuthContext, @Body() dto: StartExerciseSessionDto, @RequestId() rid?: string) {
    return this.sessions.start(ctx, dto, rid);
  }

  @Get('exercise-sessions/:sessionId')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '운동 세션 상세(수행 당시 목표 포함)' })
  get(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @RequestId() rid?: string) {
    return this.sessions.get(ctx, id, rid);
  }

  @Post('exercise-sessions/:sessionId/performances')
  @Roles('PATIENT')
  @CSRF
  @ApiOperation({ summary: '운동 항목 수행 기록(수동)', description: '세션 날짜의 계획 버전에 속한 항목만. 같은 항목은 진행 중 세션에서만 갱신. 음수·범위 밖 값 400.' })
  record(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @Body() dto: RecordPerformanceDto, @RequestId() rid?: string) {
    return this.sessions.record(ctx, id, dto, rid);
  }

  @Post('exercise-sessions/:sessionId/complete')
  @Roles('PATIENT')
  @CSRF
  @ApiOperation({ summary: '운동 세션 완료', description: '모든 항목 COMPLETED → 일정 COMPLETED, 일부 → PARTIALLY_COMPLETED. 재활 목표 달성을 판정하지 않는다.' })
  complete(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @RequestId() rid?: string) {
    return this.sessions.complete(ctx, id, rid);
  }

  @Post('exercise-sessions/:sessionId/abort')
  @Roles('PATIENT')
  @CSRF
  @ApiOperation({ summary: '운동 중단', description: '선택적 사유·불편감·치료사 확인 요청. 일정은 다시 시작할 수 있는 상태로 되돌린다.' })
  abort(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @Body() dto: AbortSessionDto, @RequestId() rid?: string) {
    return this.sessions.abort(ctx, id, dto, rid);
  }
}
