/** 기록에 나오는 측정 지표·촬영 방향·운동의 한국어 이름. 화면·Copilot·통계·리포트가 함께 쓴다. */
export const POSTURE_LABELS: Record<string, string> = {
  SHOULDER_TILT_DEG: '어깨선 기울기',
  SHOULDER_HEIGHT_OFFSET_RATIO: '어깨 상대 높이 차이(몸통 길이 대비)',
  HIP_LINE_TILT_DEG: '엉덩이선 기울기',
  HIP_HEIGHT_OFFSET_RATIO: '엉덩이 상대 높이 차이(몸통 길이 대비)',
  FRONT_TRUNK_LEAN_DEG: '몸통 중심축 기울기(정면)',
  TRUNK_LATERAL_OFFSET_RATIO: '몸통 중심점 수평 이동(몸통 길이 대비)',
  HEAD_TILT_2D_DEG: '머리 기울기',
  SIDE_HEAD_SHOULDER_OFFSET_RATIO: '귀-어깨 전후 위치(측면)',
  SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO: '귀-어깨 수평 위치(영상 기준)',
  EAR_SHOULDER_LINE_ANGLE_DEG: '귀-어깨 선 각도(측면)',
  SIDE_TRUNK_LEAN_DEG: '몸통 기울기(측면)',
};
export const VIEW_LABELS: Record<string, string> = { FRONT: '정면', BACK: '후면', LEFT_SIDE: '왼쪽 측면', RIGHT_SIDE: '오른쪽 측면' };
export const GAIT_LABELS: Record<string, string> = {
  ESTIMATED_STEP_COUNT: '추정 걸음 수',
  CADENCE_STEPS_PER_MIN: '분당 걸음 수',
  MEAN_STEP_TIME_MS: '평균 걸음 시간',
  LEFT_MEDIAN_STRIDE_TIME_MS: '왼발 보행 주기(중앙값)',
  RIGHT_MEDIAN_STRIDE_TIME_MS: '오른발 보행 주기(중앙값)',
  LEFT_KNEE_FLEXION_PROXY_RANGE_DEG: '왼쪽 무릎 굽힘 범위(영상 추정)',
  RIGHT_KNEE_FLEXION_PROXY_RANGE_DEG: '오른쪽 무릎 굽힘 범위(영상 추정)',
  STEP_TIME_SYMMETRY_INDEX_PERCENT: '걸음 시간 좌우 차이 지수',
  VALID_CYCLE_COUNT: '유효 보행 주기 수',
};
export const EXERCISE_LABELS: Record<string, string> = { ELBOW_FLEXION_EXTENSION: '팔꿈치 굽힘·폄', KNEE_FLEXION_EXTENSION: '무릎 굽힘·폄', LATERAL_ARM_RAISE: '팔 옆으로 들기' };
export const SIDE_LABELS: Record<string, string> = { LEFT: '왼쪽', RIGHT: '오른쪽' };

// ── 값 표기(통계 화면과 리포트가 같은 함수를 써서 같은 글자로 보인다) ──
export const UNIT_LABELS = { deg: '°', ratio: '(기준 길이 대비 비율)', count: '회', ms: 'ms', steps_per_min: '걸음/분', percent: '%' } as const;
type Unit = keyof typeof UNIT_LABELS;
/** 값이 없으면 0이 아니라 "측정값 없음". 반올림해서 0이면 부호를 붙이지 않는다 */
export function valueText(v: number | null, unit: Unit, digits: number): string {
  if (v === null) return '측정값 없음';
  const n = (Number(v.toFixed(digits)) || 0).toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (unit === 'ratio') return n;
  return unit === 'deg' || unit === 'percent' || unit === 'count' ? `${n}${UNIT_LABELS[unit]}` : `${n} ${UNIT_LABELS[unit]}`;
}
export const deltaText = (v: number | null, unit: Unit, digits: number): string => (v === null ? '–' : `${Number(v.toFixed(digits)) > 0 ? '+' : ''}${valueText(v, unit, digits)}`);
export const COMPARISON_REASON_LABELS = {
  INSUFFICIENT_DATA: '비교할 값이 없습니다',
  UNIT_MISMATCH: '단위가 다릅니다',
  PROTOCOL_MISMATCH: '촬영 조건이 다릅니다',
  ALGORITHM_VERSION_MISMATCH: '분석 버전·설정이 다릅니다',
  LOW_QUALITY: '품질이 제한적인 측정이 들어 있습니다',
  NO_BASELINE: '비교할 앞 기록이 없습니다',
} as const;
