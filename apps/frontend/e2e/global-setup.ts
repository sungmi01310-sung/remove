import { execFileSync } from "node:child_process";
import path from "node:path";
import { E2E_DEMO_PASSWORD, E2E_FIXED_NOW, e2eDatabaseUrl } from "./env";
import { ensurePoseCameraFixtures } from "./pose-camera-fixture";

/**
 * 실제 인증·재활 E2E 준비: 테스트 DB(이름이 _test로 끝나야 함)에 마이그레이션(비파괴) → 데이터 비우기 → 데모 Seed.
 * 매 실행을 같은 초기 상태·같은 고정 시각(E2E_FIXED_NOW)에서 시작해 테스트 간 데이터 의존성을 없앤다.
 * 개발 DB(remove_db)는 사용하지 않는다.
 */
export default async function globalSetup() {
  const backendDir = path.resolve(__dirname, "..", "..", "backend");
  const prismaCli = path.resolve(backendDir, "..", "..", "node_modules", "prisma", "build", "index.js");
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: e2eDatabaseUrl(), SEED_DEMO_PASSWORD: E2E_DEMO_PASSWORD, NODE_ENV: "test", APP_FIXED_NOW: E2E_FIXED_NOW, TEST_DATABASE_URL: e2eDatabaseUrl() };
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], { cwd: backendDir, env, stdio: "inherit" });
  const tsx = path.resolve(backendDir, "..", "..", "node_modules", "tsx", "dist", "cli.mjs");
  execFileSync(process.execPath, [tsx, "test/database/truncate-cli.ts"], { cwd: backendDir, env, stdio: "inherit" });
  execFileSync(process.execPath, [tsx, "prisma/seed.ts"], { cwd: backendDir, env, stdio: "inherit" });
  // STEP 08: 가짜 카메라 입력(공식 테스트 이미지 → 짝수 해상도 MJPEG). 원본이 없으면 pose E2E가 사유와 함께 skip
  const fixture = await ensurePoseCameraFixtures();
  if (fixture === "missing-source") console.warn("[e2e] pose.jpg 없음 — yarn setup:pose-models 실행 전에는 pose E2E를 건너뜁니다.");
}
