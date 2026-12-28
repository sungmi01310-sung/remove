import { SetMetadata } from '@nestjs/common';

export const RAW_RESPONSE_KEY = 'remove:raw-response';

/**
 * 공통 응답 봉투({success,data,requestId})를 적용하지 않고 핸들러 반환값을 그대로 응답한다.
 * Health Check처럼 외부 모니터링 도구가 단순 형식을 기대하는 엔드포인트에만 사용한다.
 */
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
