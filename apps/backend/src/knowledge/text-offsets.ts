/** AI 서버(Python)의 위치는 코드 포인트 기준이다. JS 문자열은 UTF-16이라 이모지 등이 있으면 그대로 자르면 어긋난다. */
export function sliceByCodePoint(text: string, start: number, end: number): string {
  return Array.from(text).slice(start, end).join('');
}

/** 저장된 [[쪽, 시작, 끝], ...]에서 원문 위치의 쪽 번호. 쪽이 없는 형식이거나 범위 밖이면 null */
export function pageAt(spans: unknown, offset: number): number | null {
  if (!Array.isArray(spans)) return null;
  for (const s of spans as unknown[]) {
    if (!Array.isArray(s) || s.length !== 3) return null;
    const [page, start, end] = s as [number, number, number];
    if (offset >= start && offset < end) return page;
  }
  return null;
}
