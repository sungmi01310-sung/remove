import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { map, type Observable } from 'rxjs';
import type { ApiSuccess } from '@remove/shared-types';
import { RAW_RESPONSE_KEY } from '../decorators/raw-response.decorator.js';

/** 성공 응답을 { success:true, data, requestId } 로 감싼다. @RawResponse() 핸들러는 제외. */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isRaw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [context.getHandler(), context.getClass()]);
    if (isRaw || context.getType() !== 'http') return next.handle();

    const req = context.switchToHttp().getRequest<Request>();
    return next.handle().pipe(
      map((data): ApiSuccess<unknown> => ({ success: true, data: data ?? null, requestId: req.requestId ?? 'unknown' })),
    );
  }
}
