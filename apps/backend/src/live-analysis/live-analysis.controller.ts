import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { RateLimit, RateLimitGuard } from '../rate-limit/rate-limit.guard.js';
import { CreateLiveSessionDto, StopLiveSessionDto } from './dto/live.dto.js';
import { LiveAnalysisGateway } from './live-analysis.gateway.js';
import { LiveSessionsService } from './live-sessions.service.js';

const UUID = new ParseUUIDPipe({ version: undefined });

@ApiTags('Live Analysis')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('live-analysis')
export class LiveAnalysisController {
  constructor(
    private readonly live: LiveSessionsService,
    private readonly gateway: LiveAnalysisGateway,
  ) {}

  @Post('socket-ticket')
  @Roles('PATIENT', 'THERAPIST')
  @UseGuards(RateLimitGuard)
  @RateLimit('live-socket-ticket')
  @HttpCode(200)
  @ApiOperation({ summary: '일회용 Socket Ticket 발급(30초, 1회 사용). Socket.IO auth.ticket으로만 전달 — URL·로그에 넣지 않는다' })
  ticket(@CurrentUser() ctx: AuthContext) {
    return this.live.issueTicket(ctx);
  }

  @Post('sessions')
  @Roles('PATIENT', 'THERAPIST')
  @HttpCode(200)
  @ApiOperation({ summary: '실시간 분석 세션 생성(멱등 — 기록당 1개). 원격 분석 동의 필요' })
  create(@CurrentUser() ctx: AuthContext, @Body() dto: CreateLiveSessionDto, @RequestId() rid?: string) {
    return this.live.create(ctx, dto.motionSessionId, rid);
  }

  @Get('sessions/:id')
  @Roles('PATIENT', 'THERAPIST')
  get(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.live.get(ctx, id, rid);
  }

  @Get('sessions/:id/summary')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '잠정(실시간) 결과와 확정(STEP 10) 결과를 분리해 반환. 환자는 공개된 확정 결과만' })
  summary(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.live.summary(ctx, id, rid);
  }

  @Post('sessions/:id/stop')
  @Roles('PATIENT', 'THERAPIST')
  @HttpCode(200)
  stop(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: StopLiveSessionDto, @RequestId() rid?: string) {
    return this.live.stop(ctx, id, Boolean(dto.requestFinalAnalysis), rid ?? '');
  }

  @Post('sessions/:id/final-analysis')
  @Roles('THERAPIST')
  @HttpCode(202)
  @ApiOperation({ summary: '확정 분석 요청(기존 STEP 10 MOTION_ANALYSIS 작업, 멱등)' })
  finalAnalysis(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.live.requestFinalAnalysis(ctx, id, rid ?? '');
  }

  @Get('patients/:patientId/active-session')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '담당 환자의 진행 중 실시간 세션(모니터링 동의가 있을 때만). 응급 감시 기능이 아니다' })
  async active(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return { session: await this.live.activeForPatient(ctx, patientId, rid) };
  }

  @Get('ops/metrics')
  @Roles('ADMIN')
  @ApiOperation({ summary: '운영 지표(이 인스턴스) — 연결 수·세션 수·저장소 종류만. 환자·임상 데이터 없음' })
  ops() {
    return this.gateway.opsStats();
  }
}
