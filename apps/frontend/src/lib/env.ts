/**
 * 브라우저에 노출되는 공개 설정.
 * NEXT_PUBLIC_* 값은 `next build` 시점에 번들에 인라인되므로 비밀 값을 넣지 않는다.
 * (동적 접근 process.env[key]는 인라인되지 않으므로 반드시 정적 참조로 읽는다.)
 */
export const publicEnv = {
  appName: process.env.NEXT_PUBLIC_APP_NAME ?? "RE:MOVE",
  apiBaseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? "",
} as const;

export function requireApiBaseUrl(): string {
  if (!publicEnv.apiBaseUrl) {
    throw new Error(
      "NEXT_PUBLIC_API_BASE_URL이 설정되지 않았습니다. apps/frontend/.env.local 또는 빌드 인자를 확인하세요.",
    );
  }
  return publicEnv.apiBaseUrl.replace(/\/+$/, "");
}
