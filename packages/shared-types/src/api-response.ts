/**
 * 공통 API 응답 봉투(envelope).
 * docs/12-development-environment.md §공통 응답 형식 참고.
 * Health Check 엔드포인트는 예외로 단순 상태 객체를 반환한다.
 */
export interface ApiSuccess<T> {
  success: true;
  data: T;
  requestId: string;
}

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  /** 필드 단위 검증 오류 등 제한된 상세 정보. 내부 스택·접속 정보는 포함하지 않는다. */
  details?: Array<{ field?: string; reason: string }>;
}

export interface ApiFailure {
  success: false;
  error: ApiErrorBody;
  requestId: string;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

/** STEP 02에서 실제로 발생할 수 있는 오류 코드. */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'METHOD_NOT_ALLOWED',
  'PAYLOAD_TOO_LARGE',
  'TOO_MANY_REQUESTS',
  'INTERNAL_SERVER_ERROR',
  'SERVICE_UNAVAILABLE',
  'AI_SERVER_UNAVAILABLE',
  'REQUEST_TIMEOUT',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * 향후 AI 기능 구현 단계에서 추가할 예약 코드(현재 어디에서도 발생시키지 않음).
 * POSE_DETECTION_FAILED, LOW_CONFIDENCE, INVALID_MOTION_SEQUENCE, MODEL_NOT_READY,
 * TRANSCRIPTION_FAILED, RAG_RETRIEVAL_FAILED, AI_OUTPUT_VALIDATION_FAILED
 */

/** 요청 추적 헤더 이름 (Frontend → NestJS → FastAPI 전파). */
export const REQUEST_ID_HEADER = 'x-request-id';
