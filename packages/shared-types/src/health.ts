/** GET /api/v1/health/live (NestJS) */
export interface LivenessResponse {
  status: 'ok';
  service: string;
  version: string;
  timestamp: string;
}

export type DependencyName = 'aiServer' | 'postgres' | 'redis';

/**
 * up: 실제 검사 성공 / down: 실제 검사 실패(연결 불가·타임아웃·오류 응답)
 * 검사를 구현하지 않은 의존성은 목록에 포함하지 않는다.
 */
export type DependencyStatus = 'up' | 'down';

export interface DependencyCheck {
  name: DependencyName;
  status: DependencyStatus;
  required: boolean;
  latencyMs: number;
  /** 제한된 실패 사유 코드. 호스트·접속 문자열·스택은 포함하지 않는다. */
  reason?: 'TIMEOUT' | 'CONNECTION_FAILED' | 'UNEXPECTED_RESPONSE' | 'NOT_CONFIGURED';
}

/** GET /api/v1/health/ready (NestJS) — 필수 의존성 실패 시 HTTP 503 */
export interface ReadinessResponse {
  status: 'ready' | 'not_ready';
  service: string;
  timestamp: string;
  checks: DependencyCheck[];
  /** 아직 연결 검사를 구현하지 않은 선택적 인프라 (상태를 보고하지 않음) */
  notChecked: string[];
}

/** GET /api/v1/health/ai (NestJS) */
export type AiConnectionResponse =
  | { status: 'connected'; service: 'remove-ai-server'; aiServerStatus: 'ok'; version?: string; latencyMs: number }
  | { status: 'unavailable'; service: 'remove-ai-server' };

/** GET /api/v1/health/database (NestJS, STEP 03) — 실제 `SELECT 1` 결과. 실패 시 HTTP 503 */
export type DatabaseHealthResponse =
  | {
      status: 'up';
      service: 'postgresql';
      latencyMs: number;
      /** 마지막으로 적용된 Prisma 마이그레이션 이름(없으면 null — 마이그레이션 미적용) */
      schemaVersion: string | null;
      timestamp: string;
    }
  | {
      status: 'down';
      service: 'postgresql';
      latencyMs: number;
      reason: 'TIMEOUT' | 'CONNECTION_FAILED' | 'UNEXPECTED_RESPONSE';
      timestamp: string;
    };
