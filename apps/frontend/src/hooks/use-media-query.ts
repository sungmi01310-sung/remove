"use client";

import { useSyncExternalStore } from "react";

/** CSS 미디어 쿼리 구독. 서버 렌더링 시에는 false(좁은 화면 레이아웃)로 시작한다. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", cb);
      return () => mql.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
