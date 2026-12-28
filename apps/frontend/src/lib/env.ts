/**
 * 브라우저에 노출되는 공개 설정.
 * NEXT_PUBLIC_* 값은 `next build` 시점에 번들에 인라인되므로 비밀 값을 넣지 않는다.
 * (동적 접근 process.env[key]는 인라인되지 않으므로 반드시 정적 참조로 읽는다.)
 */
export const publicEnv = {
  appName: process.env.NEXT_PUBLIC_APP_NAME ?? "RE:MOVE",
  apiBaseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? "",
  /**
   * 시연 모드(가상 데이터 화면) 허용 여부. 기본 true.
   * 실제 인증(STEP 05)이 연결된 공개 배포에서 "false"로 두면 환자·치료사·관리자 데모 화면 진입을 막는다.
   * 이 값은 인증 수단이 아니다 — 데모 화면은 서버 데이터에 접근하지 않는다.
   */
  demoMode: process.env.NEXT_PUBLIC_DEMO_MODE !== "false",
} as const;

export function requireApiBaseUrl(): string {
  if (!publicEnv.apiBaseUrl) {
    throw new Error(
      "NEXT_PUBLIC_API_BASE_URL이 설정되지 않았습니다. apps/frontend/.env.local 또는 빌드 인자를 확인하세요.",
    );
  }
  return publicEnv.apiBaseUrl.replace(/\/+$/, "");
}
