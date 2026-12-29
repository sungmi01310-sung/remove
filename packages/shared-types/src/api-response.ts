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

/** 실제로 발생할 수 있는 오류 코드 (STEP 02 공통 + STEP 05 인증·권한). */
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
  // ── STEP 05 인증·권한 ──
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_UNAUTHORIZED',
  'AUTH_TOKEN_EXPIRED',
  'AUTH_SESSION_REVOKED',
  'AUTH_REFRESH_INVALID',
  'AUTH_REFRESH_REUSED',
  'AUTH_ACCOUNT_INACTIVE',
  'AUTH_FORBIDDEN',
  'AUTH_ROLE_FORBIDDEN',
  'AUTH_ORGANIZATION_FORBIDDEN',
  'AUTH_PATIENT_ACCESS_DENIED',
  'AUTH_CSRF_INVALID',
  'AUTH_RATE_LIMITED',
  'AUTH_INVITATION_INVALID',
  'AUTH_EMAIL_TAKEN',
  'AUTH_REGISTRATION_DISABLED',
  'RESOURCE_NOT_FOUND',
  // ── STEP 06 환자 관리·재활 (환자 리소스 접근 거부·없음은 RESOURCE_NOT_FOUND 재사용) ──
  'RESOURCE_CONFLICT',
  'INVALID_STATE_TRANSITION',
  'PATIENT_INACTIVE',
  'PATIENT_CODE_TAKEN',
  'CARE_ASSIGNMENT_EXISTS',
  'CARE_ASSIGNMENT_INVALID',
  'REHAB_PLAN_INVALID_TRANSITION',
  'REHAB_PLAN_VERSION_CONFLICT',
  'REHAB_PLAN_NOT_READY',
  'EXERCISE_NOT_AVAILABLE',
  'EXERCISE_SCHEDULE_NOT_AVAILABLE',
  'EXERCISE_SESSION_INVALID',
  'EXERCISE_SESSION_ALREADY_COMPLETED',
  'EXERCISE_DUPLICATE_REQUEST',
  'CONSENT_REQUIRED',
  // ── STEP 07 비동기 AI 파이프라인·파일 ──
  'FEATURE_DISABLED',
  'IDEMPOTENCY_KEY_REUSED',
  'AI_ENGINE_UNAVAILABLE',
  'AI_JOB_NOT_CANCELLABLE',
  'AI_RESULT_NOT_READY',
  'FILE_TYPE_NOT_ALLOWED',
  'FILE_TOO_LARGE',
  'FILE_UPLOAD_INVALID',
  'FILE_NOT_READY',
  'STORAGE_UNAVAILABLE',
  // ── STEP 08 Pose 기록 ──
  'POSE_SESSION_NOT_ACTIVE',
  'POSE_SESSION_LIMIT',
  'POSE_BATCH_INVALID',
  'POSE_BATCH_CONFLICT',
  'POSE_BATCH_OUT_OF_ORDER',
  'POSE_BATCHES_INCOMPLETE',
  'POSE_MODEL_UNVERIFIED',
  // STEP 09 자세 측정
  'POSTURE_SESSION_NOT_ANALYZABLE',
  'POSTURE_REVIEW_REQUIRED',
  'POSTURE_ALREADY_PUBLISHED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * 향후 AI 기능 구현 단계에서 추가할 예약 코드(현재 어디에서도 발생시키지 않음).
 * POSE_DETECTION_FAILED, LOW_CONFIDENCE, INVALID_MOTION_SEQUENCE, MODEL_NOT_READY,
 * TRANSCRIPTION_FAILED, RAG_RETRIEVAL_FAILED, AI_OUTPUT_VALIDATION_FAILED
 */

/** 요청 추적 헤더 이름 (Frontend → NestJS → FastAPI 전파). */
export const REQUEST_ID_HEADER = 'x-request-id';
