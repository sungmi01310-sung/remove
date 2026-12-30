import type { AssignedExerciseMatch, ClassificationClass, ClassificationConfirmationDecision, ClassificationStatus } from "@remove/shared-types";

/**
 * STEP 11 운동 종류 분류 표시 문구. 점수는 Softmax 출력이며 확률·의료적 확신도·운동 정확도가 아니다.
 * 낮은 점수는 '모델이 확정하지 못함'일 뿐 잘못된 운동·의료적 위험을 뜻하지 않는다.
 */
export const CLASS_LABEL: Record<ClassificationClass, string> = {
  ELBOW_FLEXION_EXTENSION: "팔꿈치 굽힘·폄",
  KNEE_FLEXION_EXTENSION: "무릎 굽힘·폄",
  LATERAL_ARM_RAISE: "팔 옆으로 들기",
  IDLE: "정지·준비 상태",
  OTHER_MOTION: "기타 움직임(학습된 유형)",
};

export const STATUS_LABEL: Record<ClassificationStatus, string> = {
  CLASSIFIED: "운동 종류 제안",
  UNCERTAIN: "확정하지 않음(점수·차이 부족)",
  UNKNOWN: "알 수 없는 동작(학습 범위 밖 가능)",
  MIXED_MOTION: "여러 동작 혼합 — 검토 필요",
  INSUFFICIENT_DATA: "데이터 부족(기록이 짧거나 관측 부족)",
  NO_POSE: "사람이 검출되지 않음",
  UNSUPPORTED_PROTOCOL: "지원하지 않는 촬영 조건",
};

export const statusTone = (s: ClassificationStatus) => (s === "CLASSIFIED" ? "success" : s === "UNCERTAIN" || s === "MIXED_MOTION" ? "warning" : "neutral");

export const NEXT_ACTION_LABEL: Record<string, string> = {
  CONFIRM_EXERCISE_TYPE: "치료사가 운동 종류를 확인하세요",
  RECORD_MORE_DATA: "더 길게(4초 이상) 다시 기록하세요",
  SELECT_EXERCISE_MANUALLY: "운동을 직접 선택하세요",
  REVIEW_REQUIRED: "치료사 검토가 필요합니다",
};

export const MATCH_LABEL: Record<AssignedExerciseMatch, string> = {
  MATCH: "지정 운동과 일치",
  EXERCISE_TYPE_MISMATCH: "지정 운동과 다름(EXERCISE_TYPE_MISMATCH) — 치료사 확인",
  NO_ASSIGNED_EXERCISE: "지정 운동 없음",
  NOT_CLASSIFIED: "확정 예측 없음",
};

export const DECISION_LABEL: Record<ClassificationConfirmationDecision, string> = {
  CONFIRMED_PREDICTION: "예측 수용",
  MANUAL_SELECTION: "다른 운동 직접 선택",
  REJECTED_PREDICTION: "예측 거부(운동 지정 없음)",
};

export const REVIEW_LABEL: Record<string, string> = { NOT_REVIEWED: "검토 전", REVIEWED: "검토 완료", REJECTED: "검토 제외" };

export const MODEL_STATUS_LABEL: Record<string, string> = {
  TRAINED: "학습됨",
  EVALUATED: "평가됨",
  EXPERIMENTAL: "실험용(서비스 미사용)",
  DEMO_APPROVED: "데모 승인",
  ACTIVE: "배포 선택 가능(임상 검증 아님)",
  DEPRECATED: "사용 중단",
  REJECTED: "반려",
};

const FLAG: Record<string, string> = {
  EXPERIMENTAL_MODEL: "실험용 모델",
  SYNTHETIC_TRAINING_ONLY: "Synthetic 데이터로만 학습(실제 사람 동작 미검증)",
  THRESHOLDS_NOT_FROM_VALIDATION_TARGET: "판정 기준이 검증 목표를 충족하지 못해 보수적 기본값 사용",
  CAPTURE_VIEW_UNKNOWN: "촬영 방향 미지정",
  NOT_A_DIAGNOSIS: "진단이 아님",
  SCORE_IS_NOT_CALIBRATED_PROBABILITY_OF_CORRECTNESS: "점수는 정답 확률이 아님",
  PREDICTED_TYPE_REQUIRES_THERAPIST_CONFIRMATION: "예측은 치료사 확인 필요",
  UNSUPPORTED_MOTIONS_MAY_RECEIVE_HIGH_SCORES: "학습하지 않은 동작도 높은 점수를 받을 수 있음",
  WINDOW_LEVEL_CLASSIFICATION_NOT_SEGMENTATION: "4초 구간 단위 분류(운동 구간 자동 분할 아님)",
  LOW_OBSERVED_RATIO: "관측 부족",
  REFERENCE_INVALID: "몸 중심(엉덩이·어깨) 추정 불가",
  ACCEPTED: "분석에 사용",
};
export const flagText = (c: string) => FLAG[c] ?? c;
export const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);
export const num = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));
