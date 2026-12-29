import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';

/**
 * 서버의 '현재 시각' 단일 출처. 운동 일정의 '오늘', 기한 경과 판정, 진행률 집계가 모두 이 값을 사용한다.
 * 테스트·E2E는 APP_FIXED_NOW로 시각을 고정하거나 provider를 교체한다(production에서는 고정 불가).
 */
@Injectable()
export class ClockService {
  constructor(private readonly config: AppConfigService) {}

  now(): Date {
    const fixed = this.config.fixedNow;
    return fixed ? new Date(fixed.getTime()) : new Date();
  }
}
