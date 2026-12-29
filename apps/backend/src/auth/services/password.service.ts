import { randomBytes } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { argon2id, argon2Verify } from 'hash-wasm';
import { PASSWORD_POLICY } from '@remove/shared-types';

/**
 * Argon2id (hash-wasm, WebAssembly — 네이티브 바이너리 없이 Windows·Linux·Docker에서 동일하게 동작).
 * 파라미터: m=64MiB, t=3, p=1 (RFC 9106 권장 2안 기준, 개발 PC에서 1회 약 160ms 측정 — docs/21 §비밀번호).
 * STEP 03 Seed가 만든 bcrypt 해시는 검증만 지원하고, 로그인 성공 시 Argon2id로 재해싱한다.
 */
export const ARGON2_PARAMS = { memorySize: 65_536, iterations: 3, parallelism: 1, hashLength: 32 } as const;

/** 비밀번호 앞뒤 공백을 제거하지 않는다. 유니코드는 NFC로 정규화해 같은 문자가 다른 바이트로 저장되는 것을 막는다. */
export function normalizePassword(password: string): string {
  return password.normalize('NFC');
}

export interface PasswordPolicyResult {
  ok: boolean;
  reason?: 'TOO_SHORT' | 'TOO_LONG' | 'TOO_MANY_BYTES' | 'CONTROL_CHARACTER';
}

/** NIST SP 800-63B 방식: 길이 중심, 문자 조합 강제 없음. MFA가 없으므로 최소 15자 */
export function checkPasswordPolicy(password: string): PasswordPolicyResult {
  const p = normalizePassword(password);
  // 길이는 유니코드 코드 포인트 수로 센다(한글·이모지를 바이트가 아닌 글자 단위로)
  const length = Array.from(p).length;
  if (length < PASSWORD_POLICY.minLength) return { ok: false, reason: 'TOO_SHORT' };
  if (length > PASSWORD_POLICY.maxLength) return { ok: false, reason: 'TOO_LONG' };
  if (Buffer.byteLength(p, 'utf8') > PASSWORD_POLICY.maxBytes) return { ok: false, reason: 'TOO_MANY_BYTES' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return { ok: false, reason: 'CONTROL_CHARACTER' };
  return { ok: true };
}

export async function hashPassword(password: string): Promise<string> {
  return argon2id({ password: normalizePassword(password), salt: randomBytes(16), ...ARGON2_PARAMS, outputType: 'encoded' });
}

@Injectable()
export class PasswordService implements OnModuleInit {
  /** 존재하지 않는 계정에도 같은 비용의 검증을 수행하기 위한 더미 해시 */
  private dummyHash = '';

  async onModuleInit() {
    this.dummyHash = await hashPassword(randomBytes(24).toString('base64url'));
  }

  hash(password: string) {
    return hashPassword(password);
  }

  /** 해시가 없거나(초대 전 계정 등) 형식이 다르면 더미 검증 후 false */
  async verify(password: string, storedHash: string | null | undefined): Promise<boolean> {
    const p = normalizePassword(password);
    if (!storedHash) {
      await argon2Verify({ password: p, hash: this.dummyHash || (await this.ensureDummy()) });
      return false;
    }
    if (storedHash.startsWith('$argon2id$')) return argon2Verify({ password: p, hash: storedHash });
    if (/^\$2[aby]\$/.test(storedHash)) {
      // bcrypt는 72바이트 이후를 조용히 잘라내므로 그런 입력은 검증하지 않는다(묵시적 절단 금지).
      if (Buffer.byteLength(p, 'utf8') > 72) return false;
      return bcrypt.compare(p, storedHash);
    }
    await argon2Verify({ password: p, hash: this.dummyHash || (await this.ensureDummy()) });
    return false;
  }

  needsRehash(storedHash: string): boolean {
    if (!storedHash.startsWith('$argon2id$')) return true;
    return !storedHash.includes(`m=${ARGON2_PARAMS.memorySize},t=${ARGON2_PARAMS.iterations},p=${ARGON2_PARAMS.parallelism}`);
  }

  private async ensureDummy() {
    await this.onModuleInit();
    return this.dummyHash;
  }
}
