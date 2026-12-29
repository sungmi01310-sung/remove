import { Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { RateLimitService } from './rate-limit.service.js';

export const RATE_LIMIT_BUCKET = 'remove:rateLimitBucket';
/** 이 핸들러에 IP별 요청 제한을 적용한다(버킷 이름별로 카운트) */
export const RateLimit = (bucket: string) => SetMetadata(RATE_LIMIT_BUCKET, bucket);

/**
 * @RateLimit() 이 붙은 라우트만 제한한다. 클라이언트 IP는 Express req.ip를 사용하며,
 * X-Forwarded-For는 TRUST_PROXY 홉 수만큼만 신뢰한다(setup-app.ts).
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimit: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const bucket = this.reflector.getAllAndOverride<string | undefined>(RATE_LIMIT_BUCKET, [context.getHandler(), context.getClass()]);
    if (!bucket) return true;
    const req = context.switchToHttp().getRequest<Request>();
    await this.rateLimit.consumeRoute(bucket, req.ip ?? 'unknown');
    return true;
  }
}
