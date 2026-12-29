/**
 * 모델 파일을 자체 서버에서 받아 SHA-256을 검증한다(메인 스레드·Worker 공용, DOM 비의존).
 * 체크섬이 다르면 추론을 시작하지 않는다 — 가짜 좌표로 대체하지 않는다.
 */
import type { PoseModelVariant } from "@remove/shared-types";
import { POSE_MODEL_BASE_PATH, POSE_MODEL_FILES } from "../constants/pose-config";

export class PoseModelError extends Error {
  constructor(
    readonly code: "MODEL_NOT_FOUND" | "MODEL_CHECKSUM_MISMATCH" | "MODEL_FETCH_FAILED" | "WASM_LOAD_FAILED" | "MODEL_INIT_FAILED",
    message: string,
  ) {
    super(message);
    this.name = "PoseModelError";
  }
}

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function loadVerifiedModel(variant: PoseModelVariant, origin = ""): Promise<{ buffer: Uint8Array; sha256: string; loadMs: number }> {
  const spec = POSE_MODEL_FILES[variant];
  const started = performance.now();
  let res: Response;
  try {
    res = await fetch(`${origin}${POSE_MODEL_BASE_PATH}/${spec.file}`, { cache: "force-cache" });
  } catch {
    throw new PoseModelError("MODEL_FETCH_FAILED", "모델 파일을 불러오지 못했습니다.");
  }
  if (res.status === 404) throw new PoseModelError("MODEL_NOT_FOUND", "AI 모델 파일이 설치되지 않았습니다. (yarn setup:pose-models)");
  if (!res.ok) throw new PoseModelError("MODEL_FETCH_FAILED", `모델 파일을 불러오지 못했습니다(${res.status}).`);
  const ab = await res.arrayBuffer();
  const digest = await sha256Hex(ab);
  if (digest !== spec.sha256) throw new PoseModelError("MODEL_CHECKSUM_MISMATCH", "모델 파일 무결성 검증(SHA-256)에 실패했습니다.");
  return { buffer: new Uint8Array(ab), sha256: digest, loadMs: performance.now() - started };
}
