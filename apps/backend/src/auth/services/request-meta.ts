import type { Request } from 'express';

export interface RequestMeta {
  ip: string;
  userAgent?: string;
  requestId?: string;
}

/** IP는 요청 제한 키에만 쓰고 DB에 저장하지 않는다 */
export function requestMeta(req: Request): RequestMeta {
  const ua = req.headers['user-agent'];
  return { ip: req.ip ?? 'unknown', userAgent: typeof ua === 'string' ? ua.slice(0, 256) : undefined, requestId: req.requestId };
}

/** 간단한 기기 설명 (세션 목록 표시용) */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return '알 수 없는 기기';
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /Chrome\//.test(userAgent) ? 'Chrome' : /Firefox\//.test(userAgent) ? 'Firefox' : /Safari\//.test(userAgent) ? 'Safari' : /node|undici|supertest/i.test(userAgent) ? 'API 클라이언트' : '브라우저';
  const os = /Windows/.test(userAgent) ? 'Windows' : /Android/.test(userAgent) ? 'Android' : /iPhone|iPad/.test(userAgent) ? 'iOS' : /Mac OS X/.test(userAgent) ? 'macOS' : /Linux/.test(userAgent) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}
