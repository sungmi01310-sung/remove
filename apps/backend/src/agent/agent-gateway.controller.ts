import { timingSafeEqual } from 'node:crypto';
import { Body, type CanActivate, Controller, type ExecutionContext, Get, HttpCode, Injectable, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { InternalService } from '../auth/decorators/internal-service.decorator.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { AppConfigService } from '../config/app-config.service.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { AgentErrors } from './agent-errors.js';
import { AgentGatewayService, type GatewayCredentials } from './agent-gateway.service.js';
import { sha256 } from './agent.constants.js';
import { AgentArtifactDto, AgentDraftDto, AgentEventsDto, AgentEvidenceResolveDto, AgentToolRunDto } from './dto/agent-gateway.dto.js';

/** AI 서버 확인(AGENT_GATEWAY_TOKEN). 이것만으로는 어떤 기록도 볼 수 없고 실행 권한은 AgentGatewayService가 따로 본다. */
@Injectable()
export class AgentGatewayGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.agentGatewayToken;
    if (!this.config.agentEnabled || !expected) throw AuthErrors.notFound();
    const given = /^Bearer (\S{1,512})$/.exec(context.switchToHttp().getRequest<Request>().headers.authorization ?? '')?.[1] ?? '';
    // 길이가 드러나지 않게 해시끼리 비교한다
    if (!timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(expected)))) {
      this.metrics.agentAccessDenied.inc({ code: 'SERVICE_TOKEN_INVALID' });
      throw AuthErrors.unauthorized();
    }
    return true;
  }
}

const UUID = new ParseUUIDPipe({ version: undefined });
const KEY = /^[a-z0-9-]{1,80}$/;
const credentials = (r: Request): GatewayCredentials => {
  const one = (name: string) => (typeof r.headers[name] === 'string' ? r.headers[name] : undefined);
  return { capability: one('x-agent-capability'), attemptId: one('x-agent-attempt') };
};
const artifactKey = (key: string) => {
  if (!KEY.test(key)) throw AgentErrors.argumentInvalid('key');
  return key;
};

/** STEP 17 Clinical Tool Gateway(AI 서버 전용 내부 API) */
@InternalService()
@UseGuards(AgentGatewayGuard)
@Controller('internal/agent/runs/:runId')
export class AgentGatewayController {
  constructor(private readonly svc: AgentGatewayService) {}

  @Get('context')
  context(@Param('runId', UUID) id: string, @Req() r: Request) {
    return this.svc.context(id, credentials(r));
  }

  @Post('events')
  @HttpCode(200)
  events(@Param('runId', UUID) id: string, @Req() r: Request, @Body() dto: AgentEventsDto) {
    return this.svc.events(id, credentials(r), dto);
  }

  @Post('tools/:name')
  @HttpCode(200)
  tool(@Param('runId', UUID) id: string, @Param('name') name: string, @Req() r: Request, @Body() dto: AgentToolRunDto, @RequestId() rid = 'unknown') {
    return this.svc.runTool(id, credentials(r), name, dto, rid);
  }

  @Post('evidence/resolve')
  @HttpCode(200)
  evidence(@Param('runId', UUID) id: string, @Req() r: Request, @Body() dto: AgentEvidenceResolveDto) {
    return this.svc.resolveEvidence(id, credentials(r), dto.evidenceIds);
  }

  @Put('artifacts/:key')
  putArtifact(@Param('runId', UUID) id: string, @Param('key') key: string, @Req() r: Request, @Body() dto: AgentArtifactDto) {
    return this.svc.putArtifact(id, credentials(r), artifactKey(key), dto.content);
  }

  @Get('artifacts/:key')
  getArtifact(@Param('runId', UUID) id: string, @Param('key') key: string, @Req() r: Request) {
    return this.svc.getArtifact(id, credentials(r), artifactKey(key));
  }

  @Post('drafts')
  @HttpCode(200)
  draft(@Param('runId', UUID) id: string, @Req() r: Request, @Body() dto: AgentDraftDto) {
    return this.svc.createDraft(id, credentials(r), dto);
  }
}
