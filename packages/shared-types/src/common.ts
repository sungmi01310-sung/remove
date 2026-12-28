/** 공통 타입. ID는 모두 UUID 문자열(v7), 시간은 ISO-8601 UTC 문자열로 직렬화한다. */
export type Uuid = string;
/** ISO-8601 UTC (예: 2026-12-28T09:00:00.000Z). 표시는 클라이언트에서 사용자 시간대로 변환 */
export type IsoDateTime = string;
/** YYYY-MM-DD */
export type IsoDate = string;

/** 커서 기반 페이지네이션 응답 (docs/06 §1.1) */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface CursorPageQuery {
  cursor?: string;
  /** 기본 20, 최대 100 */
  limit?: number;
}

/** 비동기 AI 작업 접수 응답 (HTTP 202) */
export interface AcceptedJob {
  jobId: Uuid;
  status: 'QUEUED';
}

/** 측정 지표 코드 카탈로그 (docs/15 §4). DB는 문자열로 저장하며 CHECK로 형식만 검증한다. */
export const POSTURE_METRIC_CODES = [
  'SHOULDER_TILT',
  'PELVIS_TILT',
  'LEFT_ELBOW_ANGLE',
  'RIGHT_ELBOW_ANGLE',
  'LEFT_KNEE_ANGLE',
  'RIGHT_KNEE_ANGLE',
  'BODY_CENTER_OFFSET',
] as const;
export type PostureMetricCode = (typeof POSTURE_METRIC_CODES)[number];

export const MOTION_METRIC_CODES = [
  'REPETITION_COUNT',
  'SESSION_DURATION',
  'OBSERVED_ANGLE_MIN',
  'OBSERVED_ANGLE_MAX',
  'OBSERVED_ANGLE_RANGE',
  'REFERENCE_SEQUENCE_SIMILARITY',
  'VALID_FRAME_RATIO',
] as const;
export type MotionMetricCode = (typeof MOTION_METRIC_CODES)[number];
