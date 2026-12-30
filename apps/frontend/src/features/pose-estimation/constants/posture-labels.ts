/**
 * STEP 09 자세 측정 표시 라벨. 측정값은 영상 투영(2D) 기준 기하 값이며 진단·정상 범위가 아니다.
 * 표시 반올림은 화면에서만 한다(저장 값은 원본 정밀도).
 */
import type { PoseSessionView } from "@remove/shared-types";

export const METRIC_LABEL: Record<string, { name: string; sign: string }> = {
  SHOULDER_TILT_DEG: { name: "어깨선 기울기", sign: "+ 왼쪽 어깨 Landmark가 영상상 높음" },
  SHOULDER_HEIGHT_OFFSET_RATIO: { name: "어깨 상대 높이 차이", sign: "몸통 기준 길이 대비, + 왼쪽이 높음" },
  HIP_LINE_TILT_DEG: { name: "엉덩이 Landmark 선 기울기", sign: "+ 왼쪽 엉덩이 Landmark가 높음" },
  HIP_HEIGHT_OFFSET_RATIO: { name: "엉덩이 Landmark 상대 높이 차이", sign: "몸통 기준 길이 대비, + 왼쪽이 높음" },
  FRONT_TRUNK_LEAN_DEG: { name: "몸통 중심축 기울기(정면)", sign: "영상 수직 기준, + 원본 영상 오른쪽" },
  TRUNK_LATERAL_OFFSET_RATIO: { name: "몸통 중심점 상대 수평 이동", sign: "+ 어깨 중심이 원본 영상 오른쪽" },
  HEAD_TILT_2D_DEG: { name: "머리 기울기(귀 Landmark 선)", sign: "+ 왼쪽 귀 Landmark가 높음" },
  SIDE_HEAD_SHOULDER_OFFSET_RATIO: { name: "귀-어깨 상대 전후 위치(측면)", sign: "+ 귀가 어깨보다 전방" },
  SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO: { name: "귀-어깨 상대 수평 위치(영상 기준)", sign: "+ 귀가 원본 영상 오른쪽(전후 해석 없음)" },
  EAR_SHOULDER_LINE_ANGLE_DEG: { name: "귀-어깨 선 각도(측면)", sign: "전방 수평 0°, 수직 위 90°" },
  SIDE_TRUNK_LEAN_DEG: { name: "몸통 기울기(측면)", sign: "영상 수직 기준, + 전방" },
};

export const VIEW_LABEL: Record<PoseSessionView["captureView"], string> = { FRONT: "정면", BACK: "후면", LEFT_SIDE: "왼쪽 측면", RIGHT_SIDE: "오른쪽 측면", UNKNOWN: "미지정" };
export const METRIC_STATUS_LABEL = { AVAILABLE: "측정됨", LIMITED: "제한적", UNAVAILABLE: "측정 불가" } as const;
export const SESSION_STATUS_LABEL = { SUFFICIENT_DATA: "데이터 충분", PARTIAL_DATA: "일부 측정", INSUFFICIENT_DATA: "데이터 부족" } as const;
export const REVIEW_LABEL = { NOT_REVIEWED: "검토 전", REVIEWED: "검토 완료", REJECTED: "검토 제외" } as const;
export const COMPARISON_LABEL = { COMPARABLE: "비교 가능", COMPARISON_LIMITED: "제한적 비교", NOT_COMPARABLE: "비교 불가" } as const;

export const FLAG_LABEL: Record<string, string> = {
  LOW_VISIBILITY: "관절이 잘 보이지 않음",
  NO_POSE: "사람 미검출",
  INVALID_COORDINATE: "좌표 오류",
  OUT_OF_FRAME: "화면 밖 관절",
  ZERO_REFERENCE_LENGTH: "기준 길이 너무 짧음",
  NARROW_BASELINE: "좌우 점 간격이 너무 좁음(정면이 아닐 수 있음)",
  CAPTURE_DIRECTION_UNKNOWN: "바라보는 방향 미지정",
  CAPTURE_VIEW_UNKNOWN: "촬영 방향 미지정",
  CAMERA_ROLL_UNVERIFIED: "카메라 수평 미확인(영상 수평 기준)",
  FRAME_GAP: "기록 공백",
  INSUFFICIENT_SAMPLES: "유효 프레임 부족",
  UNSTABLE_MEASUREMENT: "측정값 변동 큼",
  CAPTURE_PROTOCOL_MISMATCH: "선택한 촬영 방향과 좌표가 맞지 않을 수 있음",
  WARMUP_NOT_APPLIED: "기록이 짧아 준비 구간 미적용",
  SHORT_ANALYSIS_WINDOW: "분석 구간이 짧음",
  DUPLICATE_OR_REVERSED_TIMESTAMP: "중복·역순 시간 제외",
  CAPTURE_SEGMENT_CHANGED: "카메라 변경 구간 포함",
  FRAME_SIZE_CHANGED: "영상 크기 변경",
  OUTSIDE_ANALYSIS_WINDOW: "분석 구간 밖",
};
export const flagLabel = (f: string) => FLAG_LABEL[f] ?? f;

export function formatMetric(value: number | null, unit: "deg" | "ratio"): string {
  if (value === null) return "측정 불가";
  return unit === "deg" ? `${value.toFixed(1)}°` : `${(value * 100).toFixed(1)}%`;
}
export const unitLabel = (unit: "deg" | "ratio") => (unit === "deg" ? "°" : "% (기준 길이 대비)");
