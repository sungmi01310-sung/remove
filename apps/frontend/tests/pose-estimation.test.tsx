/**
 * STEP 08 Pose Estimation 프론트엔드 단위 테스트.
 * - 순수 로직(좌표 변환·품질 플래그·스케줄러·수집기·업로더·설정 일치)은 실제 코드를 그대로 검증한다.
 * - 카메라(getUserMedia)·fetch·모델 로더는 테스트 더블(mock)로 대체한다 → "실제 MediaPipe 모델 실행" 검증이 아니다.
 *   실제 모델 실행은 Playwright E2E(가짜 카메라 + 실제 모델 파일)에서 검증한다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POSE_MODEL_SHA256, type LandmarkBatchRequest, type PoseFrameRecord, type PoseLandmarkTuple } from "@remove/shared-types";
import { PoseConsentPanel } from "@/features/pose-estimation/components/pose-consent-panel";
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_FILES, POSE_MODEL_NAME, POSE_SDK_VERSION } from "@/features/pose-estimation/constants/pose-config";
import { buildConstraints, cameraErrorMessage, useCamera } from "@/features/pose-estimation/hooks/use-camera";
import { FrameScheduler } from "@/features/pose-estimation/services/frame-scheduler";
import { LandmarkCollector } from "@/features/pose-estimation/services/landmark-collector";
import { classifyUploadError, LandmarkUploader } from "@/features/pose-estimation/services/landmark-uploader";
import { loadVerifiedModel, PoseModelError } from "@/features/pose-estimation/services/model-loader";
import { canvasBufferSize, computeDisplayRect, toCanvasPoint } from "@/features/pose-estimation/utils/coordinate-transform";
import { assessQuality, smoothForDisplay, toTuples } from "@/features/pose-estimation/utils/landmark-processing";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const lm = (x: number, y: number, visibility?: number) => ({ x, y, z: -0.1, visibility, presence: 0.9 });
const fullBody = (): PoseLandmarkTuple[] => Array.from({ length: 33 }, () => [0.5, 0.5, -0.1, 0.99, 0.99]);

describe("설정 ↔ 모델 매니페스트", () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "scripts", "pose-models.manifest.json"), "utf8"));
  it("모델 파일·체크섬·SDK 버전이 매니페스트·공유 상수와 같다", () => {
    for (const [variant, spec] of Object.entries(POSE_MODEL_FILES)) {
      const m = manifest.models[variant.toLowerCase()];
      expect(spec.file).toBe(m.file);
      expect(spec.sha256).toBe(m.sha256);
      expect(spec.bytes).toBe(m.bytes);
      expect(spec.sha256).toBe(POSE_MODEL_SHA256[variant as keyof typeof POSE_MODEL_SHA256]);
    }
    expect(POSE_SDK_VERSION).toBe(manifest.sdk.version);
    expect(POSE_MODEL_NAME).toBe(manifest.modelInfo.name);
    expect(POSE_MODEL_FILE_VERSION).toBe(manifest.modelInfo.modelVersion);
  });
  it("설치된 SDK 패키지 버전이 고정값과 같다", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "apps", "frontend", "package.json"), "utf8"));
    expect(pkg.dependencies["@mediapipe/tasks-vision"]).toBe(POSE_SDK_VERSION);
  });
});

describe("좌표 변환(영상 ↔ Canvas 정렬)", () => {
  it("contain: 16:9 영상을 4:3 상자에 넣으면 위아래 여백", () => {
    const r = computeDisplayRect(1280, 720, 800, 600, "contain");
    expect(r).toEqual({ x: 0, y: 75, width: 800, height: 450 });
  });
  it("cover: 짧은 쪽을 채우고 넘치는 부분은 잘린다", () => {
    const r = computeDisplayRect(1280, 720, 800, 600, "cover");
    expect(r.height).toBe(600);
    expect(r.x).toBeCloseTo(-133.333, 2);
  });
  it("정규화 좌표 → Canvas 픽셀, 거울 모드는 좌우 반전, DPR 반영", () => {
    const rect = computeDisplayRect(1280, 720, 800, 600, "contain");
    expect(toCanvasPoint(0, 0, rect, 800, false, 1)).toEqual({ x: 0, y: 75 });
    expect(toCanvasPoint(0, 0, rect, 800, true, 1)).toEqual({ x: 800, y: 75 });
    expect(toCanvasPoint(0.5, 0.5, rect, 800, true, 2)).toEqual({ x: 800, y: 600 });
    expect(canvasBufferSize(800, 600, 2)).toEqual({ width: 1600, height: 1200 });
  });
  it("크기가 0이면 빈 영역", () => {
    expect(computeDisplayRect(0, 0, 800, 600, "contain").width).toBe(0);
  });
});

describe("좌표 처리·품질 플래그", () => {
  it("33개·유한값일 때만 변환하고, 없는 visibility는 null", () => {
    expect(toTuples(Array.from({ length: 32 }, () => lm(0.5, 0.5, 0.9)))).toBeNull();
    expect(toTuples([lm(Number.NaN, 0.5), ...Array.from({ length: 32 }, () => lm(0.5, 0.5))])).toBeNull();
    const t = toTuples(Array.from({ length: 33 }, () => lm(0.5, 0.5)))!;
    expect(t[0]).toEqual([0.5, 0.5, -0.1, null, 0.9]);
  });
  it("미검출 → NO_POSE, 전신 → TRACKING, 하체가 프레임 밖 → OUT_OF_FRAME + PARTIAL_BODY (좌표는 자르지 않음)", () => {
    expect(assessQuality(null, 0).flags).toEqual(["NO_POSE"]);
    expect(assessQuality(fullBody(), 1)).toMatchObject({ tracking: "TRACKING", flags: [] });
    const legs = fullBody();
    for (const i of [25, 26, 27, 28]) legs[i] = [0.5, 1.4, -0.1, 0.99, 0.99];
    const q = assessQuality(legs, 1);
    expect(q.flags).toEqual(["OUT_OF_FRAME", "PARTIAL_BODY"]);
    expect(q.tracking).toBe("PARTIAL_TRACKING");
    expect(legs[27]![1]).toBe(1.4);
  });
  it("관절 수가 다르면 MISSING_LANDMARKS, 값이 비정상이면 INVALID_COORDINATES", () => {
    expect(assessQuality(null, 1, 20).flags).toEqual(["MISSING_LANDMARKS"]);
    expect(assessQuality(null, 1, 33).flags).toEqual(["INVALID_COORDINATES"]);
  });
  it("표시용 EMA는 원본을 바꾸지 않고, 미검출이면 이전 값으로 채우지 않는다", () => {
    const a = fullBody();
    const b = fullBody().map((t) => [t[0] + 0.1, t[1], t[2], t[3], t[4]] as PoseLandmarkTuple);
    const s = smoothForDisplay(a, b, 0.5)!;
    expect(s[0]![0]).toBeCloseTo(0.55);
    expect(b[0]![0]).toBeCloseTo(0.6);
    expect(smoothForDisplay(a, null, 0.5)).toBeNull();
  });
});

describe("프레임 스케줄러(Backpressure)", () => {
  it("추론 중 새 프레임은 버리고(최신 프레임 우선), 같은 영상 프레임은 건너뛴다", () => {
    const s = new FrameScheduler(1000);
    const tok = s.offer(10, 0)!;
    expect(tok).not.toBeNull();
    expect(s.offer(20, 5)).toBeNull(); // busy
    expect(s.complete(tok)).toBe(true);
    expect(s.offer(10, 10)).toBeNull(); // 같은 mediaTime
    expect(s.stats).toMatchObject({ inputFrames: 3, inferredFrames: 1, droppedBusy: 1, skippedDuplicate: 1 });
  });
  it("최대 FPS 제한", () => {
    const s = new FrameScheduler(10);
    s.complete(s.offer(1, 0)!);
    expect(s.offer(2, 50)).toBeNull();
    expect(s.offer(3, 100)).not.toBeNull();
    expect(s.stats.throttled).toBe(1);
  });
  it("reset 후 늦게 도착한 결과는 버린다, timestamp는 단조 증가", () => {
    const s = new FrameScheduler(1000);
    const tok = s.offer(1, 0)!;
    s.reset();
    expect(s.complete(tok)).toBe(false);
    expect(s.nextTimestamp(100)).toBe(100);
    expect(s.nextTimestamp(100)).toBe(101);
    expect(s.nextTimestamp(50)).toBe(102);
  });
});

const frame = (i: number, t: number, detected = true): PoseFrameRecord => ({
  frameIndex: i,
  relativeTimeMs: t,
  sourceMediaTimeMs: t,
  inferenceDurationMs: 9,
  frameWidth: 1280,
  frameHeight: 720,
  detectedPoseCount: detected ? 1 : 0,
  normalized: detected ? fullBody() : null,
  world: detected ? fullBody() : null,
  qualityFlags: detected ? [] : ["NO_POSE"],
});

describe("좌표 수집기(기록 FPS·배치·버퍼 상한)", () => {
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  it("기록 FPS로 샘플링하고 배치 크기에 도달하면 확정한다", () => {
    const c = new LandmarkCollector({ recordingFps: 10, maxBatchFrames: 3, maxBatchIntervalMs: 10_000, maxPendingBatches: 5 }, id);
    for (let i = 0; i < 12; i++) c.offer(frame(i, i * 33)); // 30fps 입력 → 10fps 기록
    expect(c.recordedFrames).toBe(4);
    expect(c.pending).toHaveLength(1);
    expect(c.pending[0]).toMatchObject({ sequenceNumber: 1, frameCount: 3, segmentIndex: 0 });
  });
  it("시간 간격으로도 확정하고, 간격이 크면 FRAME_GAP(누락 프레임을 만들어 채우지 않음)", () => {
    const c = new LandmarkCollector({ recordingFps: 10, maxBatchFrames: 30, maxBatchIntervalMs: 500, maxPendingBatches: 5 }, id);
    c.offer(frame(0, 0));
    c.offer(frame(1, 600));
    expect(c.pending).toHaveLength(1);
    expect(c.pending[0]!.frames[1]!.qualityFlags).toContain("FRAME_GAP");
    expect(c.pending[0]!.frameCount).toBe(2);
  });
  it("전송 대기 배치가 상한을 넘으면 overflow로 수집을 멈춘다", () => {
    const c = new LandmarkCollector({ recordingFps: 1000, maxBatchFrames: 1, maxBatchIntervalMs: 10_000, maxPendingBatches: 2 }, id);
    for (let i = 0; i < 5; i++) c.offer(frame(i, i * 10));
    expect(c.overflow).toBe(true);
    expect(c.offer(frame(9, 999))).toBe(false);
  });
  it("새 구간: 현재 배치를 확정하고 구간 번호 증가, discard는 버퍼를 비운다", () => {
    const c = new LandmarkCollector({ recordingFps: 10, maxBatchFrames: 30, maxBatchIntervalMs: 10_000, maxPendingBatches: 5 }, id);
    c.offer(frame(0, 0));
    c.newSegment(100);
    c.offer(frame(1, 200));
    c.flush(300, true);
    expect(c.pending.map((b) => b.segmentIndex)).toEqual([0, 1]);
    expect(c.lastSequenceNumber).toBe(2);
    c.discard();
    expect(c.pending).toHaveLength(0);
  });
});

const batch = (seq: number): LandmarkBatchRequest => ({ schemaVersion: "1.0", batchId: `b-${seq}`, sequenceNumber: seq, segmentIndex: 0, firstTimestampMs: 0, lastTimestampMs: 0, frameCount: 1, frames: [frame(seq, seq)] });

describe("좌표 배치 업로더(순차 전송·재시도)", () => {
  const noSleep = () => Promise.resolve();
  it("순서대로 전송하고 성공한 배치만 제거한다", async () => {
    const sent: number[] = [];
    const q = [batch(1), batch(2)];
    const u = new LandmarkUploader(q, { send: async (b) => (sent.push(b.sequenceNumber), { batchId: b.batchId, sequenceNumber: b.sequenceNumber, frameCount: 1, replayed: false, storedFrameCount: b.sequenceNumber }), maxRetries: 2, baseDelayMs: 1, sleep: noSleep });
    await u.kick();
    expect(sent).toEqual([1, 2]);
    expect(q).toHaveLength(0);
    expect(u.state).toBe("IDLE");
    expect(u.serverStoredFrames).toBe(2);
  });
  it("네트워크 오류는 같은 배치(같은 batchId)를 재시도하고 replayed 응답을 센다", async () => {
    let calls = 0;
    const ids: string[] = [];
    const u = new LandmarkUploader([batch(1)], {
      send: async (b) => {
        ids.push(b.batchId);
        if (++calls === 1) throw { status: null, code: "NETWORK_ERROR" };
        return { batchId: b.batchId, sequenceNumber: 1, frameCount: 1, replayed: true, storedFrameCount: 1 };
      },
      maxRetries: 2,
      baseDelayMs: 1,
      sleep: noSleep,
    });
    await u.kick();
    expect(ids).toEqual(["b-1", "b-1"]);
    expect(u.replayed).toBe(1);
    expect(u.pendingCount).toBe(0);
  });
  it("재시도 한도 초과 → FAILED_RETRYABLE(배치 유지), retry로 다시 전송", async () => {
    let fail = true;
    const u = new LandmarkUploader([batch(1)], {
      send: async (b) => {
        if (fail) throw { status: 503, code: "STORAGE_UNAVAILABLE" };
        return { batchId: b.batchId, sequenceNumber: 1, frameCount: 1, replayed: false, storedFrameCount: 1 };
      },
      maxRetries: 2,
      baseDelayMs: 1,
      sleep: noSleep,
    });
    await u.kick();
    expect(u.state).toBe("FAILED_RETRYABLE");
    expect(u.pendingCount).toBe(1);
    fail = false;
    await u.retry();
    expect(u.pendingCount).toBe(0);
  });
  it("4xx(동의 없음·세션 종료)는 재시도하지 않고 FATAL", async () => {
    let calls = 0;
    const u = new LandmarkUploader([batch(1)], { send: async () => { calls++; throw { status: 409, code: "POSE_SESSION_NOT_ACTIVE" }; }, maxRetries: 5, baseDelayMs: 1, sleep: noSleep });
    await u.kick();
    expect(calls).toBe(1);
    expect(u.state).toBe("FATAL");
    expect(classifyUploadError({ status: 429 })).toBe("RETRY");
    expect(classifyUploadError({ status: 403 })).toBe("FATAL");
  });
  it("stop: 큐를 비우고 이후 전송하지 않는다", async () => {
    const q = [batch(1), batch(2)];
    const send = vi.fn();
    const u = new LandmarkUploader(q, { send, maxRetries: 1, baseDelayMs: 1, sleep: noSleep });
    u.stop();
    await u.kick();
    expect(send).not.toHaveBeenCalled();
    expect(q).toHaveLength(0);
  });
});

describe("모델 로더 — SHA-256 검증 (fetch는 테스트 더블)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("파일이 없으면 MODEL_NOT_FOUND", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(loadVerifiedModel("LITE")).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
  });
  it("내용이 다르면 MODEL_CHECKSUM_MISMATCH (합성 좌표로 대체하지 않음)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 })));
    const err = await loadVerifiedModel("FULL").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PoseModelError);
    expect((err as PoseModelError).code).toBe("MODEL_CHECKSUM_MISMATCH");
  });
  it("네트워크 실패는 MODEL_FETCH_FAILED", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await expect(loadVerifiedModel("LITE")).rejects.toMatchObject({ code: "MODEL_FETCH_FAILED" });
  });
});

describe("카메라 훅 (getUserMedia는 테스트 더블)", () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  afterEach(() => {
    if (original) Object.defineProperty(navigator, "mediaDevices", original);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
  function fakeStream() {
    const listeners: Record<string, () => void> = {};
    const track = { stop: vi.fn(), getSettings: () => ({ width: 1280, height: 720, frameRate: 30, deviceId: "cam-1" }), addEventListener: (ev: string, cb: () => void) => (listeners[ev] = cb) };
    return { stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream, track, listeners };
  }
  function install(getUserMedia: (c: MediaStreamConstraints) => Promise<MediaStream>) {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(getUserMedia), enumerateDevices: vi.fn(async () => []), addEventListener: vi.fn(), removeEventListener: vi.fn() } });
    return navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
  }

  it("마이크는 요청하지 않는다(audio:false)", () => {
    expect(buildConstraints(null, "user").audio).toBe(false);
    expect(buildConstraints("cam-2", "user").video).toMatchObject({ deviceId: { exact: "cam-2" } });
  });
  it("시작 → STREAMING(실제 전달받은 설정), stop → Track 정지", async () => {
    const f = fakeStream();
    const gum = install(async () => f.stream);
    const { result } = renderHook(() => useCamera({ current: null }));
    expect(gum).not.toHaveBeenCalled(); // 버튼을 누르기 전에는 권한을 요청하지 않는다
    await act(async () => void (await result.current.start()));
    expect(gum.mock.calls[0]![0]).toMatchObject({ audio: false });
    expect(result.current.state).toBe("STREAMING");
    expect(result.current.settings).toMatchObject({ width: 1280, height: 720, frameRate: 30 });
    act(() => result.current.stop());
    expect(f.track.stop).toHaveBeenCalled();
    expect(result.current.state).toBe("STOPPED");
  });
  it("권한 거부 → 사용자용 오류 메시지", async () => {
    install(async () => { throw new DOMException("denied", "NotAllowedError"); });
    const { result } = renderHook(() => useCamera({ current: null }));
    await act(async () => void (await result.current.start()));
    expect(result.current.state).toBe("ERROR");
    expect(result.current.error).toEqual({ code: "NotAllowedError", message: cameraErrorMessage("NotAllowedError") });
  });
  it("장치 분리(Track ended) → STOPPED + ENDED", async () => {
    const f = fakeStream();
    install(async () => f.stream);
    const { result } = renderHook(() => useCamera({ current: null }));
    await act(async () => void (await result.current.start()));
    act(() => f.listeners.ended!());
    expect(result.current.state).toBe("STOPPED");
    expect(result.current.error?.code).toBe("ENDED");
  });
  it("권한 대기 중 언마운트하면 늦게 도착한 Stream을 즉시 정지한다", async () => {
    const f = fakeStream();
    let resolve!: (s: MediaStream) => void;
    install(() => new Promise<MediaStream>((r) => (resolve = r)));
    const { result, unmount } = renderHook(() => useCamera({ current: null }));
    let pending!: Promise<boolean>;
    act(() => void (pending = result.current.start()));
    unmount();
    resolve(f.stream);
    expect(await pending).toBe(false);
    expect(f.track.stop).toHaveBeenCalled();
  });
});

describe("동의 패널", () => {
  it("항목별 상태를 보여 주고 원본 영상 저장(D)은 선택할 수 없다", () => {
    render(<PoseConsentPanel status={{ CAMERA: true, AI_PROCESSING: false }} editable onGrant={vi.fn()} onRevoke={vi.fn()} />);
    expect(screen.getByTestId("consent-CAMERA")).toHaveAttribute("data-granted", "true");
    expect(screen.getByTestId("consent-LANDMARK_DATA_STORAGE")).toHaveAttribute("data-granted", "false");
    expect(screen.getByTestId("consent-RAW_VIDEO")).toHaveAttribute("data-granted", "false");
    expect(screen.getByTestId("consent-RAW_VIDEO").querySelector("button")).toBeNull();
  });
  it("치료사(읽기 전용)는 동의를 대신할 수 없다", () => {
    render(<PoseConsentPanel status={{}} editable={false} />);
    expect(screen.getByTestId("pose-consents").querySelectorAll("button")).toHaveLength(0);
  });
});
