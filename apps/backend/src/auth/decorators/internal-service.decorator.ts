import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from './public.decorator.js';

export const IS_INTERNAL_SERVICE_KEY = 'remove:isInternalService';
/**
 * 다른 서버가 부르는 내부 API. 로그인 Cookie와 CSRF Token을 쓰지 않으므로 반드시 전용 Token Guard(@UseGuards)와 함께 쓴다.
 * API 문서에는 나오지 않는다.
 */
export const InternalService = () => applyDecorators(Public(), SetMetadata(IS_INTERNAL_SERVICE_KEY, true), ApiExcludeController());
