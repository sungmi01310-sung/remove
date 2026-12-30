/**
 * STEP 12 보행 분석 표시 라벨. 이벤트는 영상 좌표로 추정한 Proxy이며, 수치는 진단·정상 범위·점수가 아니다.
 */
import type { GaitCaptureView, GaitQualityStatus, WalkingDirection, WalkingMode } from "@remove/shared-types";

export const GAIT_VIEW_LABEL: Record<GaitCaptureView, string> = {
  LEFT_SIDE: "왼쪽 측면(왼쪽 몸이 카메라 쪽)",
  RIGHT_SIDE: "오른쪽 측면(오른쪽 몸이 카메라 쪽)",
  FRONT: "정면(제한 — 분석 미지원)",
  BACK: "후면(제한 — 분석 미지원)",
  UNKNOWN: "미지정",
};
export const DIRECTION_LABEL: Record<WalkingDirection, string> = {
  IMAGE_LEFT_TO_RIGHT: "영상 왼쪽 → 오른쪽",
  IMAGE_RIGHT_TO_LEFT: "영상 오른쪽 → 왼쪽",
  TOWARDS_CAMERA: "카메라 쪽으로(분석 미지원)",
  AWAY_FROM_CAMERA: "카메라 반대쪽으로(분석 미지원)",
  UNKNOWN: "모름",
};
export const MODE_LABEL: Record<WalkingMode, string> = { OVERGROUND: "바닥 보행", TREADMILL: "트레드밀(분석 미지원)", UNKNOWN: "모름" };
export const QUALITY_LABEL: Record<GaitQualityStatus, string> = {
  VALID: "분석 가능",
  LIMITED: "제한적 분석",
  INSUFFICIENT_DATA: "데이터 부족",
  UNSUPPORTED_PROTOCOL: "지원하지 않는 촬영 조건",
  NOT_ANALYZABLE: "분석 불가",
};
export const QUALITY_TONE: Record<GaitQualityStatus, "success" | "warning" | "neutral" | "danger"> = {
  VALID: "success",
  LIMITED: "warning",
  INSUFFICIENT_DATA: "neutral",
  UNSUPPORTED_PROTOCOL: "neutral",
  NOT_ANALYZABLE: "danger",
};
export const EVENT_LABEL = { INITIAL_CONTACT_PROXY: "발 접촉 추정(IC Proxy)", FOOT_OFF_PROXY: "발 이탈 추정(FO Proxy)" } as const;
export const SIDE_LABEL = { LEFT: "왼발", RIGHT: "오른발" } as const;
export const CYCLE_LABEL = { COMPLETE: "완전 주기", PARTIAL: "부분 주기", INTERRUPTED: "중단된 주기", LIMITED: "제한 주기" } as const;
export const SEGMENT_LABEL: Record<string, string> = {
  PREPARATION: "준비",
  WALKING_CANDIDATE: "보행 후보",
  VALID_WALKING_SEGMENT: "유효 보행 구간",
  STOPPED: "정지",
  TURNING: "방향 전환·반대 이동",
  LOST_TRACKING: "추적 끊김",
  INSUFFICIENT_DATA: "데이터 부족",
};
export const DIRECTION_STATUS_LABEL: Record<string, string> = {
  DIRECTION_CONFIRMED: "진행 방향 확인",
  DIRECTION_UNCERTAIN: "진행 방향 불확실",
  DIRECTION_MISMATCH: "선택한 방향과 실제 이동이 다름",
  TURN_DETECTED: "방향 전환 감지",
  STATIONARY: "이동 없음(정지)",
};
export const GAIT_FLAG_LABEL: Record<string, string> = {
  LOW_VISIBILITY: "관절이 잘 보이지 않음",
  FOOT_OCCLUSION: "한쪽 발 가림",
  MISSING_LANDMARKS: "골반·몸통 좌표 부족",
  LOW_OBSERVATION_RATE: "관측 FPS 부족(보간으로 보완하지 않음)",
  INSUFFICIENT_FRAMES: "기록 프레임 수 부족",
  EXCESSIVE_FRAME_GAP: "긴 기록 공백",
  SHORT_WALKING_SEGMENT: "짧은 보행 구간",
  INSUFFICIENT_GAIT_CYCLES: "보행 주기 수 부족",
  DIRECTION_UNCERTAIN: "진행 방향 불확실",
  DIRECTION_MISMATCH: "진행 방향 불일치",
  TURN_DETECTED: "방향 전환",
  STATIONARY: "이동 없음",
  MULTIPLE_PERSON_SUSPECTED: "다른 사람 등장 의심",
  EVENT_SEQUENCE_MISMATCH: "이벤트 순서 불일치",
  CAMERA_ROLL_UNVERIFIED: "카메라 기울기 미확인",
  PERSPECTIVE_UNVERIFIED: "원근 미보정",
  UNCALIBRATED_DISTANCE: "실제 거리 미보정",
  UNVALIDATED_EVENT_ESTIMATION: "이벤트 추정 미검증",
  TORSO_SCALE_UNSTABLE: "몸통 기준 길이 변동 큼",
  UNSUPPORTED_CAPTURE_VIEW: "지원하지 않는 촬영 방향",
  UNSUPPORTED_WALKING_DIRECTION: "지원하지 않는 진행 방향",
  UNSUPPORTED_WALKING_MODE: "지원하지 않는 보행 모드",
  MIRRORED_PREVIEW_NOT_USED_FOR_MEASUREMENT: "거울 표시는 측정에 쓰지 않음",
  NO_VALID_WALKING_SEGMENT: "유효 보행 구간 없음",
  TIMESTAMP_ISSUES: "Timestamp 이상 프레임 제외",
  POSSIBLE_MISSED_EVENT: "이벤트 누락 의심",
  NOT_A_DIAGNOSIS: "진단 아님",
};
export const gaitFlag = (f: string) => GAIT_FLAG_LABEL[f] ?? f;

/** 기록 FPS: 보행 이벤트는 짧은 시간 사건이라 자세·운동 기록(10 FPS)보다 높게 저장한다(엔진 최소 관측 FPS 12) */
export const GAIT_RECORDING_FPS = 30;
