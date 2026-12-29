import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type {
  AiConnectionResponse,
  DatabaseHealthResponse,
  LivenessResponse,
  ReadinessResponse,
} from '@remove/shared-types';
import { RawResponse } from '../common/decorators/raw-response.decorator.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { HealthService } from './health.service.js';
import { Public } from '../auth/decorators/public.decorator.js';

/**
 * Health Check는 모니터링 도구 호환을 위해 공통 응답 봉투를 적용하지 않는다(@RawResponse).
 * 응답에는 비밀번호·키·접속 문자열·내부 주소·스택을 포함하지 않는다.
 */
@ApiTags('health')
@RawResponse()
/** Health API는 인증 없이 최소 상태 정보만 제공한다(@Public) */
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness — 프로세스 응답 여부' })
  @ApiResponse({ status: 200, description: '{ status: "ok", service, version, timestamp }' })
  live(): LivenessResponse {
    return this.health.live();
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness — PostgreSQL·Redis(필수), AI 서버(선택) 실제 연결 검사' })
  @ApiResponse({ status: 200, description: '필수 의존성 모두 up' })
  @ApiResponse({ status: 503, description: '필수 의존성 중 하나 이상 down' })
  async ready(@RequestId() requestId: string, @Res({ passthrough: true }) res: Response): Promise<ReadinessResponse> {
    const result = await this.health.ready(requestId);
    res.status(result.status === 'ready' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }

  @Get('ai')
  @ApiOperation({ summary: 'NestJS → FastAPI 내부 연결 확인' })
  @ApiResponse({ status: 200, description: '{ status: "connected", ... }' })
  @ApiResponse({ status: 503, description: '{ status: "unavailable", service }' })
  async ai(@RequestId() requestId: string, @Res({ passthrough: true }) res: Response): Promise<AiConnectionResponse> {
    const result = await this.health.ai(requestId);
    res.status(result.status === 'connected' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }

  @Get('database')
  @ApiOperation({ summary: 'PostgreSQL 연결 확인 (Prisma, SELECT 1) + 적용된 마지막 마이그레이션' })
  @ApiResponse({ status: 200, description: '{ status: "up", latencyMs, schemaVersion }' })
  @ApiResponse({ status: 503, description: '{ status: "down", reason }' })
  async database(@Res({ passthrough: true }) res: Response): Promise<DatabaseHealthResponse> {
    const result = await this.health.database();
    res.status(result.status === 'up' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }
}
