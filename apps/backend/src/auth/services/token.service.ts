import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppConfigService } from '../../config/app-config.service.js';
import type { JwtPayload } from '../interfaces/jwt-payload.interface.js';

export const JWT_ALGORITHM = 'HS256' as const;

/** SHA-256 hex — Refresh Token·초대 토큰은 이 해시만 DB에 저장한다(원문 저장 금지) */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 256비트 난수 불투명 토큰 (base64url) */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  signAccessToken(payload: Pick<JwtPayload, 'sub' | 'sid' | 'membershipId' | 'organizationId' | 'role'>): Promise<string> {
    return this.jwt.signAsync(
      { sub: payload.sub, sid: payload.sid, membershipId: payload.membershipId, organizationId: payload.organizationId, role: payload.role },
      {
        secret: this.config.jwtAccessSecret,
        algorithm: JWT_ALGORITHM,
        expiresIn: this.config.accessTokenTtlSeconds,
        issuer: this.config.jwtIssuer,
        audience: this.config.jwtAudience,
      },
    );
  }

  newRefreshToken(): { token: string; hash: string } {
    const token = generateOpaqueToken();
    return { token, hash: sha256Hex(token) };
  }
}
