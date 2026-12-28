/**
 * 차트 팔레트 — dataviz 검증 스크립트로 확인(라이트 배경 #FFFFFF, CVD 인접 ΔE ≥ 11.9, 대비 ≥ 3:1).
 * 고정 순서로 배정하며 상태색(success/warning/danger)·AI 색은 시리즈에 쓰지 않는다.
 * 좌/우 비교는 색 + 선 스타일(실선/점선)을 함께 써 색만으로 구분하지 않는다.
 */
export const SERIES = ["#1664E8", "#C0397E", "#8A6D00"] as const;
/** '이전' 같은 맥락 값용 중립 회색 */
export const CONTEXT = "#9FB0C6";
export const GRID = "#E8EDF3";
export const AXIS = "#5B6B80";
export const REFERENCE = "#5B6B80";

export interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
}
