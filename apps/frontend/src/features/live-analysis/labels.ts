import type { LiveConnectionStatus, LiveFeedbackType, LiveMotionState, LiveQualityStatus, LiveResultStage } from "@remove/shared-types";

/** 실시간 피드백 문구 — 촬영·측정 상태 안내만(진단·처방·정확도 평가·강도 조절 문구 없음) */
export const FEEDBACK_TEXT: Record<LiveFeedbackType, string> = {
  TRACKING_LOST: "사람이 감지되지 않습니다. 화면 안으로 들어와 주세요.",
  OUT_OF_FRAME: "측정 관절이 화면 밖에 있습니다.",
  LOW_VISIBILITY: "측정 관절이 잘 보이지 않습니다. 조명·촬영 방향을 확인해 주세요.",
  INSUFFICIENT_OBSERVATION: "관측이 충분하지 않아 측정을 잠시 보류합니다.",
  MEASUREMENT_PAUSED: "측정을 일시정지했습니다.",
  MEASUREMENT_RESUMED: "측정을 다시 진행합니다.",
  REPETITION_OBSERVED: "반복 동작이 관찰되었습니다(잠정).",
  CONFIGURED_RANGE_REACHED: "설정된 범위에 도달했습니다(잠정).",
  NETWORK_UNSTABLE: "네트워크가 불안정합니다. 측정이 지연될 수 있습니다.",
  STREAM_DELAYED: "서버 처리가 지연되고 있습니다.",
  MEASURING: "측정 중입니다.",
};

export const MOTION_STATE_LABEL: Record<LiveMotionState, string> = {
  UNINITIALIZED: "시작 자세 확인 중",
  READY: "준비",
  MOVING_UP: "움직이는 중",
  TOP_REACHED: "설정 범위 도달",
  MOVING_DOWN: "돌아오는 중",
  COMPLETED: "반복 관찰",
  INTERRUPTED: "측정 끊김(다시 시작 자세 확인)",
};
/** 상태 타임라인 그래프의 세로 위치 */
export const MOTION_STATE_LEVEL: Record<LiveMotionState, number> = { UNINITIALIZED: 0, INTERRUPTED: 0, READY: 1, MOVING_UP: 2, TOP_REACHED: 3, MOVING_DOWN: 2, COMPLETED: 1 };

export const QUALITY_LABEL: Record<LiveQualityStatus, string> = { GOOD: "양호", LIMITED: "제한적", INSUFFICIENT: "부족" };

export const CONNECTION_LABEL: Record<LiveConnectionStatus, string> = {
  CONNECTING: "연결 중",
  CONNECTED: "연결됨",
  RECONNECTING: "재연결 중",
  DISCONNECTED: "연결 끊김",
  STALE: "데이터 지연",
  PAUSED: "일시정지",
  EXPIRED: "세션 만료",
};

export const STAGE_LABEL: Record<LiveResultStage, string> = {
  PREVIEW: "브라우저 미리보기",
  PROVISIONAL: "실시간 잠정 결과",
  FINAL_ANALYSIS_PENDING: "확정 분석 진행 중",
  FINAL_ANALYSIS_COMPLETED: "확정 분석 완료(치료사 검토 전)",
  THERAPIST_REVIEWED: "치료사 검토 완료",
  PUBLISHED: "환자에게 공개됨",
};

export const ERROR_TEXT: Record<string, string> = {
  SOCKET_TICKET_EXPIRED: "연결 인증이 만료되었습니다. 다시 연결합니다.",
  ORIGIN_NOT_ALLOWED: "허용되지 않은 접속 경로입니다.",
  LIVE_ACCESS_REVOKED: "접근 권한이 회수되었습니다.",
  LIVE_CONSENT_REVOKED: "동의가 철회되어 실시간 분석을 중단했습니다.",
  LIVE_MONITORING_CONSENT_REQUIRED: "환자가 실시간 확인(F)에 동의하지 않았습니다.",
  LIVE_SESSION_NOT_FOUND: "실시간 세션을 찾을 수 없습니다.",
  LIVE_SESSION_NOT_ACTIVE: "진행 중인 실시간 세션이 아닙니다.",
  LIVE_SESSION_EXPIRED: "실시간 세션 시간이 끝났습니다.",
  WRITER_LEASE_HELD: "다른 창(기기)에서 이미 측정 중입니다.",
  WRITER_LEASE_EXPIRED: "다른 창에서 측정을 넘겨받았습니다.",
  LIVE_STORE_UNAVAILABLE: "서버가 연결을 확인하지 못해 잠시 기록을 멈췄습니다. 자동으로 다시 시도합니다.",
  RATE_LIMIT_EXCEEDED: "전송이 너무 잦아 일부 프레임을 건너뛰었습니다.",
  SERVER_PRESSURE: "서버가 바빠 일부 프레임을 건너뛰었습니다.",
  INSECURE_TRANSPORT: "보안 연결(HTTPS/WSS)이 아니어서 실시간 분석을 시작하지 않습니다.",
};
