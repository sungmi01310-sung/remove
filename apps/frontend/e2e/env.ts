import path from "node:path";
import { config } from "dotenv";

config({ path: path.resolve(__dirname, "..", "..", "backend", ".env"), quiet: true });

/** E2E 전용 데모 비밀번호(테스트 DB에만 Seed). 실제 계정 비밀번호 아님 */
export const E2E_DEMO_PASSWORD = "e2e demo password for portfolio";
/** E2E 고정 시각: 2027-01-13(수) 12:00 KST — 백엔드 ClockService·Seed가 같은 값을 써서 "오늘의 운동"이 실행일과 무관하게 재현된다 */
export const E2E_FIXED_NOW = "2027-01-13T03:00:00.000Z";
export const E2E_API_PORT = Number(process.env.E2E_API_PORT ?? 4100);
export const E2E_WEB_PORT = Number(process.env.E2E_PORT ?? 3100);

export function e2eDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw) throw new Error("TEST_DATABASE_URL이 필요합니다 (apps/backend/.env 또는 CI 환경변수).");
  if (!new URL(raw).pathname.replace(/^\//, "").endsWith("_test")) throw new Error("안전 장치: E2E DB 이름은 _test로 끝나야 합니다.");
  return raw;
}
