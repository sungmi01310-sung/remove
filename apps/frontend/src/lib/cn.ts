/** 조건부 className 결합 (clsx 대체 — 의존성 추가 없이 사용). 문자열이 아닌 값(false, null, 0 등)은 무시한다. */
export function cn(...values: unknown[]): string {
  return values.filter((v): v is string => typeof v === "string" && v.length > 0).join(" ");
}
