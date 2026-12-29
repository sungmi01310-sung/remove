import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';

/** 로그인 전(익명) 요청의 결합 값 */
export const ANONYMOUS_BINDING = 'anon';

/**
 * 세션 결합 Signed Double-Submit CSRF 토큰 (OWASP CSRF Cheat Sheet).
 * 형식: <nonce>.<binding>.<HMAC-SHA256(CSRF_SECRET, nonce.binding)>
 * - binding = 세션 ID(로그인 후) 또는 'anon'(로그인 전)
 * - 서버는 ① Header == Cookie ② HMAC 유효 ③ binding == 현재 요청의 세션을 모두 확인한다.
 *   → 다른 세션에서 발급된 토큰, 위조·변조 토큰, Cookie만 있는 요청을 거부한다.
 */
@Injectable()
export class CsrfService {
  constructor(private readonly config: AppConfigService) {}

  private sign(nonce: string, binding: string): string {
    return createHmac('sha256', this.config.csrfSecret).update(`${nonce}.${binding}`).digest('base64url');
  }

  issue(binding: string): string {
    const nonce = randomBytes(18).toString('base64url');
    return `${nonce}.${binding}.${this.sign(nonce, binding)}`;
  }

  /** 토큰이 유효하면 결합 값(binding)을 반환, 아니면 null */
  parse(token: string | undefined): string | null {
    if (!token || token.length > 256) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [nonce, binding, mac] = parts as [string, string, string];
    const expected = Buffer.from(this.sign(nonce, binding));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return binding;
  }

  equal(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }
}
