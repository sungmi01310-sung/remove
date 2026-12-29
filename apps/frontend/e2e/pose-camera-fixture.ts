import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

/**
 * STEP 08 가짜 카메라 입력(MJPEG) 생성.
 * - 입력: MediaPipe 공식 테스트 이미지 pose.jpg(Apache-2.0, google-ai-edge/mediapipe tasks/testdata/vision) — `yarn setup:pose-models`가 SHA-256 검증 후 내려받음.
 *   실제 환자 데이터가 아니며 Git에 커밋하지 않는다(.gitignore).
 * - Chromium --use-file-for-fake-video-capture는 짝수 해상도만 허용한다(원본 1000×667 → NotFoundError).
 *   그래서 브라우저 Canvas로 1280×720 검정 배경에 비율을 유지해 가운데 배치(레터박스)하고 JPEG로 재인코딩한 뒤 60프레임 연결한다.
 * - 사람이 없는 장면(미검출 시나리오)용 회색 화면 MJPEG도 만든다.
 */
export const POSE_FIXTURE_DIR = path.resolve(__dirname, "fixtures", "pose");
export const POSE_CAMERA_FILE = path.join(POSE_FIXTURE_DIR, "pose-1280x720.mjpeg");
export const BLANK_CAMERA_FILE = path.join(POSE_FIXTURE_DIR, "blank-1280x720.mjpeg");
const SOURCE = path.join(POSE_FIXTURE_DIR, "pose.jpg");
const MANIFEST = path.resolve(__dirname, "..", "..", "..", "scripts", "pose-models.manifest.json");
const STAMP = path.join(POSE_FIXTURE_DIR, "camera-fixture.sha256");

export const FIXTURE_WIDTH = 1280;
export const FIXTURE_HEIGHT = 720;

export function poseFixtureAvailable(): boolean {
  return existsSync(POSE_CAMERA_FILE) && existsSync(BLANK_CAMERA_FILE);
}

export async function ensurePoseCameraFixtures(): Promise<"ready" | "generated" | "missing-source"> {
  if (!existsSync(SOURCE)) return "missing-source";
  const src = readFileSync(SOURCE);
  const sha = createHash("sha256").update(src).digest("hex");
  const expected = JSON.parse(readFileSync(MANIFEST, "utf8")).fixtures["pose.jpg"].sha256 as string;
  if (sha !== expected) throw new Error("pose.jpg 체크섬이 매니페스트와 다릅니다(허가된 테스트 자산만 사용).");
  if (poseFixtureAvailable() && existsSync(STAMP) && readFileSync(STAMP, "utf8").trim() === sha) return "ready";

  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const page = await browser.newPage();
    const dataUrl = `data:image/jpeg;base64,${src.toString("base64")}`;
    const [poseJpeg, blankJpeg] = await page.evaluate(
      async ({ dataUrl, w, h }) => {
        const img = new Image();
        img.src = dataUrl;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, w, h);
        const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        const pose = canvas.toDataURL("image/jpeg", 0.92).split(",")[1]!;
        ctx.fillStyle = "#808080";
        ctx.fillRect(0, 0, w, h);
        const blank = canvas.toDataURL("image/jpeg", 0.92).split(",")[1]!;
        return [pose, blank];
      },
      { dataUrl, w: FIXTURE_WIDTH, h: FIXTURE_HEIGHT },
    );
    const frames = (b64: string) => Buffer.concat(Array.from({ length: 60 }, () => Buffer.from(b64, "base64")));
    writeFileSync(POSE_CAMERA_FILE, frames(poseJpeg));
    writeFileSync(BLANK_CAMERA_FILE, frames(blankJpeg));
    writeFileSync(STAMP, sha);
    return "generated";
  } finally {
    await browser.close();
  }
}

/** 공식 기대 좌표(원본 이미지 기준)를 레터박스된 1280×720 프레임 기준으로 변환 */
export function toLetterboxed(x: number, y: number, srcW = 1000, srcH = 667) {
  const scale = Math.min(FIXTURE_WIDTH / srcW, FIXTURE_HEIGHT / srcH);
  const dw = srcW * scale;
  const dh = srcH * scale;
  return { x: (x * dw + (FIXTURE_WIDTH - dw) / 2) / FIXTURE_WIDTH, y: (y * dh + (FIXTURE_HEIGHT - dh) / 2) / FIXTURE_HEIGHT };
}

/** 공식 기대값 pbtxt(x,y)만 읽기 */
export function officialExpectedLandmarks(): Array<{ x: number; y: number }> {
  const text = readFileSync(path.join(POSE_FIXTURE_DIR, "pose_landmarks.pbtxt"), "utf8");
  return [...text.matchAll(/landmark \{([^}]*)\}/g)].map((m) => ({
    x: Number(/x: ([-0-9.e]+)/.exec(m[1]!)![1]),
    y: Number(/y: ([-0-9.e]+)/.exec(m[1]!)![1]),
  }));
}
