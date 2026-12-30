import type { AnalyzedBodySide, ExerciseCaptureView, ExerciseQualityStatus, ExerciseRepetitionStatus, ExerciseType } from "@remove/shared-types";

/**
 * STEP 10 운동 동작 분석 표시 문구. 진단·정상/비정상·점수·처방 표현을 쓰지 않는다.
 * 각도는 영상에 투영된 2D 각도(PROJECTED_2D_ANGLE)이며 각도계 측정값이 아니다.
 */
export const EXERCISE_LABEL: Record<ExerciseType, string> = {
  ELBOW_FLEXION_EXTENSION: "팔꿈치 굽힘·폄",
  KNEE_FLEXION_EXTENSION: "무릎 굽힘·폄",
  LATERAL_ARM_RAISE: "팔 옆으로 들기",
};

export const SIDE_LABEL: Record<AnalyzedBodySide, string> = { LEFT: "왼쪽", RIGHT: "오른쪽" };

export const EXERCISE_VIEW_LABEL: Record<ExerciseCaptureView, string> = {
  FRONT: "정면",
  LEFT_SIDE: "왼쪽 측면(왼쪽 몸이 카메라 쪽)",
  RIGHT_SIDE: "오른쪽 측면(오른쪽 몸이 카메라 쪽)",
  UNKNOWN: "미지정",
};

export const METRIC_NAME: Record<string, string> = {
  ELBOW_FLEXION_PROXY_DEG: "팔꿈치 굽힘 추정 각도",
  KNEE_FLEXION_PROXY_DEG: "무릎 굽힘 추정 각도",
  SHOULDER_ELEVATION_PROXY_DEG: "팔 들어올림 추정 각도",
};

export const CONVENTION_LABEL: Record<string, string> = {
  FLEXION_PROXY_180_MINUS_INTERIOR: "180° − 관절 내부각(펴면 0°에 가까움)",
  INTERIOR_ANGLE: "어깨 꼭짓점 내부각(엉덩이–어깨–팔꿈치)",
};

export const QUALITY_LABEL: Record<ExerciseQualityStatus, string> = {
  VALID: "분석 가능",
  LIMITED: "제한적",
  INSUFFICIENT_DATA: "데이터 부족",
  UNSUPPORTED_PROTOCOL: "지원하지 않는 촬영 조건",
  NOT_ANALYZABLE: "분석 불가",
};

export const REP_STATUS_LABEL: Record<ExerciseRepetitionStatus, string> = {
  COMPLETED: "완료",
  PARTIAL: "부분",
  INTERRUPTED: "중단",
  REJECTED_BY_ANALYSIS_RULE: "분석 규칙상 제외",
};

export const REVIEW_LABEL: Record<string, string> = { NOT_REVIEWED: "검토 전", REVIEWED: "검토 완료", REJECTED: "검토 제외" };

export const REFERENCE_STATUS_LABEL: Record<string, string> = {
  COMPARED: "비교함",
  COMPARISON_NOT_AVAILABLE: "비교 불가",
  REFERENCE_INCOMPATIBLE: "기준 동작 조건 불일치",
};

export const REFERENCE_SOURCE_LABEL: Record<string, string> = {
  SYNTHETIC_REFERENCE: "합성 기준(기술 시연용)",
  CONSENTED_DEMO_REFERENCE: "동의받은 시연 기준",
  THERAPIST_APPROVED_REFERENCE: "치료사 승인 기준",
};

export const COMPARISON_LABEL: Record<string, string> = { COMPARABLE: "비교 가능", COMPARISON_LIMITED: "제한적 비교", NOT_COMPARABLE: "비교 불가" };

export const COMPARE_METRIC_LABEL: Record<string, string> = {
  REPETITION_COUNT: "반복 횟수",
  OBSERVED_ANGLE_RANGE: "관찰 각도 범위",
  MAXIMUM_ANGLE: "최대 각도",
  MINIMUM_ANGLE: "최소 각도",
  MEDIAN_REPETITION_DURATION: "반복 시간(중앙값)",
  REFERENCE_MEDIAN_NORMALIZED_DISTANCE: "기준 동작 DTW 거리(중앙값)",
};

const FLAG: Record<string, string> = {
  // 품질·관찰
  INSUFFICIENT_OBSERVATION: "관찰 프레임 부족",
  OBSERVATION_GAP: "관찰 공백",
  FRAME_GAP: "프레임 간격 큼",
  INTERPOLATED_FRAME: "짧은 누락 보간",
  SHORT_SEGMENT: "짧은 구간",
  LOW_VISIBILITY: "관절 가시성 낮음",
  MISSING_LANDMARKS: "관절 누락",
  OUT_OF_FRAME: "화면 밖",
  SHORT_VECTOR: "관절 간 거리 너무 짧음",
  NO_POSE: "사람 미검출",
  INVALID_COORDINATE: "좌표 오류",
  DUPLICATE_OR_REVERSED_TIMESTAMP: "중복·역순 시간",
  FRAME_SIZE_CHANGED: "프레임 크기 변경",
  CAPTURE_SEGMENT_CHANGED: "촬영 구간 변경(카메라 전환)",
  POSSIBLE_SUBJECT_CHANGE: "대상자 변경 가능성",
  SELECTED_SIDE_LIKELY_OCCLUDED: "선택한 측면이 가려졌을 가능성",
  CAPTURE_PROTOCOL_MISMATCH: "촬영 조건 불일치",
  UNSUPPORTED_CAPTURE_VIEW: "지원하지 않는 촬영 방향",
  INTERRUPTED_REPETITION: "중단된 반복",
  INSUFFICIENT_VALID_SAMPLES: "유효 표본 부족",
  TARGET_ZONE_NOT_OBSERVED: "목표 구간 미관찰",
  SEGMENT_TOO_SHORT_FOR_FILTER: "구간이 짧아 기본 평활 대신 대체 방법 사용",
  // 반복 판정 사유(엔지니어링 규칙)
  AMPLITUDE_BELOW_MINIMUM: "움직임 폭이 분석 규칙의 최소값보다 작음",
  REP_TOO_SHORT: "반복 시간이 분석 규칙의 최소값보다 짧음",
  REP_TOO_LONG: "반복 시간이 분석 규칙의 최대값보다 김",
  TARGET_ZONE_NOT_CONFIRMED: "목표 구간 유지가 확인되지 않음",
  RETURNED_WITHOUT_TARGET: "목표 구간 없이 복귀",
  RECORDING_ENDED_DURING_REPETITION: "반복 중 기록 종료",
  SEGMENT_BREAK_DURING_REPETITION: "반복 중 구간 끊김(공백·촬영 변경)",
  // 한계
  PROJECTED_2D_ANGLE_FROM_ESTIMATED_LANDMARKS: "추정 관절 좌표로 계산한 영상 평면(2D) 각도",
  PERSPECTIVE_AND_CAMERA_ANGLE_AFFECT_VALUE: "원근·카메라 각도에 따라 값이 달라짐",
  OCCLUSION_AFFECTS_LANDMARK_ESTIMATE: "가림이 관절 추정에 영향",
  NOT_A_GONIOMETER_MEASUREMENT: "각도계 측정값이 아님",
  CAPTURE_VIEW_NOT_FULLY_VERIFIABLE: "촬영 방향을 완전히 확인할 수 없음",
  REPETITION_THRESHOLDS_ARE_ENGINEERING_SETTINGS: "반복 인식 기준은 엔지니어링 설정(임상 목표 아님)",
  NOT_A_DIAGNOSIS: "진단이 아님",
  NOT_CLINICAL_SHOULDER_ABDUCTION_ANGLE: "임상 어깨 외전 각도가 아님",
  MIRRORED_PREVIEW_NOT_USED_FOR_MEASUREMENT: "거울 표시는 측정에 사용하지 않음",
  CAMERA_ROLL_UNVERIFIED: "카메라 기울기 미확인",
  // 기준 비교
  REFERENCE_NOT_AVAILABLE: "사용 가능한 기준 동작 없음",
  REFERENCE_NOT_APPROVED: "승인되지 않은 기준",
  REFERENCE_TOO_SHORT: "기준 동작이 너무 짧음",
  NO_COMPARABLE_REPETITION: "비교할 완료 반복 없음",
  NO_ADMISSIBLE_PATH: "허용 범위 안 정렬 경로 없음",
  DIFFERENT_BODY_SIDE: "측면 다름",
  DIFFERENT_CAPTURE_VIEW: "촬영 방향 다름",
  DIFFERENT_ANGLE_METRIC: "각도 지표 다름",
  DIFFERENT_ANGLE_CONVENTION: "각도 규약 다름",
  DIFFERENT_EXERCISE_TYPE: "운동 종류 다름",
  DIFFERENT_EXERCISE_VERSION: "운동 버전 다름",
  INCOMPATIBLE_COORDINATE_SYSTEM: "좌표계 다름",
  INCOMPATIBLE_DEFINITION_VERSION: "분석 정의 버전 다름",
  INCOMPATIBLE_ALGORITHM_VERSION: "알고리즘 주 버전 다름",
  // 결과 비교
  DIFFERENT_EXERCISE: "운동 다름",
  DIFFERENT_METRIC: "지표 다름",
  DIFFERENT_ANALYSIS_DEFINITION: "분석 정의 다름",
  DIFFERENT_REFERENCE: "기준 동작 다름",
  DIFFERENT_POSE_MODEL: "Pose 모델 다름",
  DIFFERENT_ALGORITHM_VERSION: "알고리즘 세부 버전 다름",
  LIMITED_SESSION_QUALITY: "품질 제한 결과 포함",
  REJECTED_BY_REVIEW: "검토 제외 결과 포함",
  CAMERA_POSITION_UNVERIFIED: "카메라 위치·높이·거리 동일 여부 미확인",
  VALUE_UNAVAILABLE: "값 없음",
};

/** 코드 → 표시 문구(모르는 코드는 숨기지 않고 그대로 표시) */
export const flagText = (code: string) => FLAG[code] ?? code;

export const fmtDeg = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(digits)}°`);
export const fmtSec = (ms: number | null | undefined) => (ms === null || ms === undefined || !Number.isFinite(ms) ? "—" : `${(ms / 1000).toFixed(2)}초`);
export const fmtDps = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(1)}°/s`);
