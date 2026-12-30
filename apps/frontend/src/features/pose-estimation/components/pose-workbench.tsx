"use client";

/**
 * 실시간 Pose Estimation 작업대(STEP 08). 실제 MediaPipe Pose Landmarker를 브라우저에서 실행한다.
 * 카메라·모델·프레임 처리·렌더링·기록은 각각의 Hook/서비스가 맡고, 이 컴포넌트는 조립과 표시만 한다.
 * 표시하는 수치는 기술적인 추론·기록 성능이며 임상 지표가 아니다(체형·균형·정확도 점수 없음).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { PoseFrameRecord, PoseModelVariant } from "@remove/shared-types";
import { POSE_LANDMARK_NAMES } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/cn";
import { DEFAULT_POSE_VARIANT, POSE_INSPECTOR_INTERVAL_MS, POSE_MODEL_FILE_VERSION, POSE_SDK_VERSION } from "../constants/pose-config";
import { useCamera } from "../hooks/use-camera";
import { usePoseEstimation, type LiveFrame, type PerfSnapshot } from "../hooks/use-pose-estimation";

const TRACKING_LABEL = { TRACKING: "전신 추적 중", PARTIAL_TRACKING: "일부 관절만 추적", NO_POSE: "사람이 감지되지 않음" } as const;
const MODEL_STATE_LABEL = { NOT_LOADED: "모델 미로드", LOADING: "AI 모델을 불러오는 중입니다.", READY: "모델 준비됨", ERROR: "모델 오류" } as const;

/** 촬영 환경·추적 품질 안내(진단·처방 문구 없음) */
function guidance(live: LiveFrame | null): string | null {
  if (!live) return null;
  const f = live.frame.qualityFlags;
  if (f.includes("NO_POSE")) return "화면에 한 사람이 들어오도록 해주세요.";
  if (f.includes("OUT_OF_FRAME")) return "일부 관절이 화면 밖에 있습니다.";
  if (f.includes("PARTIAL_BODY")) return "분석하려는 신체 부위가 화면에 보이도록 해주세요.";
  if (f.includes("LOW_VISIBILITY")) return "관절 추적 상태가 불안정합니다. 충분한 조명을 확보해주세요.";
  return null;
}

export interface RecordingSlotContext {
  /** 추론 프레임 수신 콜백 등록(null이면 해제) */
  onFrame: (cb: ((f: PoseFrameRecord) => void) | null) => void;
  /** 카메라 장치가 바뀌었을 때 호출될 콜백 등록(기록 구간 분리용) */
  onSegmentChange: (cb: (() => void) | null) => void;
  cameraLive: boolean;
  modelReady: boolean;
  perf: () => PerfSnapshot;
  durations: () => number[];
  engine: ReturnType<typeof usePoseEstimation>["engineInfo"];
  capture: { width: number; height: number; frameRate: number | null; mirrored: boolean } | null;
  stopAll: () => void;
  /** 초당 4회 갱신되는 최신 추론 프레임(STEP 10 실시간 각도 미리보기용 — 화면 표시 전용) */
  live: LiveFrame | null;
}

/** 기록 패널 렌더러(컨텍스트를 JSX props로 전달 — 렌더 중 Ref 값을 읽지 않음) */
function RecordingSlotHost({ render, ctx }: { render: (ctx: RecordingSlotContext) => ReactNode; ctx: RecordingSlotContext }) {
  return <>{render(ctx)}</>;
}

export interface PoseWorkbenchProps {
  /** 기록(서버 저장) UI — 동의·세션 상태에 따라 부모가 제공 */
  recordingSlot?: (ctx: RecordingSlotContext) => ReactNode;
  /** 기록 중에는 모델·카메라 장치 변경을 막는다(좌표 연속성) — 카메라 변경은 새 기록 구간으로 분리 */
  lockModel?: boolean;
  /** 개발·벤치마크용: 실행 경로 강제(메인 스레드), GPU 시도 여부 */
  forceMainThread?: boolean;
  preferGpu?: boolean;
  initialVariant?: PoseModelVariant;
  /** 서비스 동의(카메라·AI 처리)가 유효할 때만 카메라를 켤 수 있다 */
  canStartCamera: boolean;
  blockedReason?: string;
  showInspectorDefault?: boolean;
  /** STEP 10: Skeleton에서 강조할 측정 관절 3개(A-B-C) */
  highlightJoints?: readonly number[];
}

export function PoseWorkbench({ recordingSlot, canStartCamera, blockedReason, showInspectorDefault = false, lockModel = false, forceMainThread = false, preferGpu = true, initialVariant, highlightJoints }: PoseWorkbenchProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameCbRef = useRef<((f: PoseFrameRecord) => void) | null>(null);
  const segmentChangedRef = useRef<(() => void) | null>(null);
  // 기록 패널이 이벤트 핸들러·Effect에서만 호출하는 등록 함수(렌더 중 Ref 접근 없음)
  const registerFrame = useCallback((cb: ((f: PoseFrameRecord) => void) | null) => {
    frameCbRef.current = cb;
  }, []);
  const registerSegment = useCallback((cb: (() => void) | null) => {
    segmentChangedRef.current = cb;
  }, []);
  const [variant, setVariant] = useState<PoseModelVariant>(initialVariant ?? DEFAULT_POSE_VARIANT);
  const [mirrored, setMirrored] = useState(true);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showPoints, setShowPoints] = useState(true);
  const [showInspector, setShowInspector] = useState(showInspectorDefault);
  const [coordKind, setCoordKind] = useState<"normalized" | "world">("normalized");
  const [deviceId, setDeviceId] = useState<string>("");

  const camera = useCamera(videoRef);
  const pose = usePoseEstimation(videoRef, canvasRef, {
    mirrored,
    fit: "contain",
    showSkeleton,
    showPoints,
    highlight: highlightJoints,
    smoothing: 0.6,
    onFrame: (f) => frameCbRef.current?.(f),
  });

  // 제한된 주기(초당 4회)로만 UI 갱신 — 매 프레임 React 렌더링 금지
  const [live, setLive] = useState<LiveFrame | null>(null);
  const [perf, setPerf] = useState<PerfSnapshot | null>(null);
  const { running, latestRef, perfSnapshot } = pose;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      setLive(latestRef.current);
      setPerf(perfSnapshot());
    }, POSE_INSPECTOR_INTERVAL_MS);
    return () => clearInterval(t);
  }, [running, latestRef, perfSnapshot]);

  const cameraLive = camera.state === "STREAMING";
  const modelReady = pose.modelState === "READY";

  // 카메라와 모델이 모두 준비되면 추론 루프 시작, 카메라가 꺼지면 정지
  useEffect(() => {
    if (cameraLive && modelReady) pose.startLoop();
    if (!cameraLive) pose.stopLoop();
  }, [cameraLive, modelReady, pose]);

  const startCamera = useCallback(async () => {
    const ok = await camera.start(deviceId || null);
    if (ok && pose.modelState !== "READY") await pose.loadModel(variant, preferGpu, forceMainThread);
  }, [camera, deviceId, forceMainThread, pose, preferGpu, variant]);

  const stopAll = useCallback(() => {
    pose.stopLoop();
    camera.stop();
    setLive(null);
  }, [camera, pose]);

  const switchDevice = useCallback(
    async (id: string) => {
      setDeviceId(id);
      if (!cameraLive) return;
      pose.stopLoop();
      pose.resetTracking();
      segmentChangedRef.current?.();
      await camera.start(id || null);
    },
    [camera, cameraLive, pose],
  );

  const changeVariant = useCallback(
    async (v: PoseModelVariant) => {
      // 모델 변경은 기록 중에 하지 않는다(부모가 기록 중이면 선택을 비활성화)
      setVariant(v);
      pose.stopLoop();
      pose.disposeEngine();
      if (cameraLive) await pose.loadModel(v, preferGpu, forceMainThread);
    },
    [cameraLive, forceMainThread, pose, preferGpu],
  );

  const guide = !cameraLive ? (camera.state === "IDLE" ? "카메라를 연결해주세요." : null) : pose.modelState === "LOADING" ? MODEL_STATE_LABEL.LOADING : guidance(live);
  const info = pose.engineInfo;
  const capture = camera.settings ? { width: camera.settings.width, height: camera.settings.height, frameRate: camera.settings.frameRate, mirrored } : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
        <section aria-label="실시간 영상" className="flex flex-col gap-3">
          <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-navy" data-testid="pose-stage">
            <video ref={videoRef} className="absolute inset-0 h-full w-full object-contain" style={mirrored ? { transform: "scaleX(-1)" } : undefined} muted playsInline aria-label="카메라 미리보기" />
            <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" data-testid="pose-canvas" aria-hidden />
            {!cameraLive ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
                <p className="text-[15px] font-semibold">{camera.state === "REQUESTING_PERMISSION" ? "카메라 권한을 기다리는 중입니다." : "카메라가 꺼져 있습니다."}</p>
                <p className="max-w-sm text-[13px] text-white/70">영상은 이 브라우저 안에서만 처리되며 서버로 전송되지 않습니다.</p>
              </div>
            ) : null}
            <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
              <Badge tone={cameraLive ? "success" : "neutral"}>{cameraLive ? "카메라 연결됨" : "카메라 꺼짐"}</Badge>
              <Badge tone={modelReady ? "info" : pose.modelState === "ERROR" ? "danger" : "neutral"}>{MODEL_STATE_LABEL[pose.modelState]}</Badge>
              {live ? (
                <span data-testid="pose-tracking" data-state={live.tracking}>
                  <Badge tone={live.tracking === "TRACKING" ? "success" : live.tracking === "PARTIAL_TRACKING" ? "warning" : "neutral"}>{TRACKING_LABEL[live.tracking]}</Badge>
                </span>
              ) : null}
            </div>
          </div>
          {guide ? (
            <p role="status" aria-live="polite" className="rounded-md bg-canvas px-3 py-2 text-[14px] text-ink" data-testid="pose-guidance">
              {guide}
            </p>
          ) : null}
          {camera.error ? (
            <Alert tone="warning" title={camera.error.message} live>
              <span className="font-mono text-[12px]">{camera.error.code}</span>
            </Alert>
          ) : null}
          {pose.modelError ? (
            <Alert tone="danger" title="실제 AI 추론을 사용할 수 없습니다" live action={<Button size="sm" variant="secondary" onClick={() => void pose.loadModel(variant, preferGpu, forceMainThread)}>다시 시도</Button>}>
              {pose.modelError.message} <span className="font-mono text-[12px]">({pose.modelError.code})</span>
            </Alert>
          ) : null}
        </section>

        <div className="flex flex-col gap-5">
          <Panel title="카메라·모델" headingLevel={3}>
            <div className="flex flex-col gap-3">
              {!canStartCamera && blockedReason ? <Alert tone="info" title={blockedReason} /> : null}
              <div className="flex flex-wrap gap-2">
                {camera.state === "REQUESTING_PERMISSION" ? (
                  <Button variant="secondary" onClick={camera.cancelRequest}>
                    권한 요청 취소
                  </Button>
                ) : cameraLive ? (
                  <Button variant="secondary" onClick={stopAll}>
                    카메라 종료
                  </Button>
                ) : (
                  <Button onClick={() => void startCamera()} disabled={!canStartCamera}>
                    카메라 시작
                  </Button>
                )}
              </div>
              <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
                카메라 선택
                <Select
                  value={deviceId}
                  disabled={camera.state === "REQUESTING_PERMISSION"}
                  onChange={(e) => void switchDevice(e.target.value)}
                  options={[{ value: "", label: "기본 카메라" }, ...camera.devices.map((d) => ({ value: d.deviceId, label: d.label }))]}
                />
              </label>
              <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
                모델
                <Select
                  value={variant}
                  disabled={lockModel}
                  onChange={(e) => void changeVariant(e.target.value as PoseModelVariant)}
                  options={[
                    { value: "FULL", label: "Pose Landmarker Full (기본)" },
                    { value: "LITE", label: "Pose Landmarker Lite (저사양)" },
                  ]}
                />
              </label>
              <Switch checked={mirrored} onCheckedChange={setMirrored} label="미러 표시" description="원본 좌표는 바꾸지 않고 화면 표시만 반전" />
              <Switch checked={showSkeleton} onCheckedChange={setShowSkeleton} label="스켈레톤 표시" />
              <Switch checked={showPoints} onCheckedChange={setShowPoints} label="관절 점 표시" />
              <Switch checked={showInspector} onCheckedChange={setShowInspector} label="Landmark Inspector(개발용)" />
            </div>
          </Panel>

          <Panel title="측정 정보" description="기술적인 추론 성능(임상 지표 아님)" headingLevel={3}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]" data-testid="pose-metrics">
              <dt className="text-ink-2">인식 관절 / 유효 관절</dt>
              <dd className="tabular font-semibold">{live?.frame.normalized ? `${live.frame.normalized.length} / ${live.visibleCount}` : "—"}</dd>
              <dt className="text-ink-2">영상 해상도</dt>
              <dd className="tabular font-semibold">{camera.settings ? `${camera.settings.width}×${camera.settings.height}` : "—"}</dd>
              <dt className="text-ink-2">모델</dt>
              <dd className="font-semibold">{info ? `${info.variant} · ${POSE_MODEL_FILE_VERSION}` : "—"}</dd>
              <dt className="text-ink-2">실행 경로 · Delegate</dt>
              <dd className="font-semibold" data-testid="pose-runtime">{info ? `${info.executionPath === "WORKER" ? "Web Worker" : "메인 스레드"} · ${info.delegate}` : "—"}</dd>
              <dt className="text-ink-2">입력 / 추론 / 렌더 FPS</dt>
              <dd className="tabular font-semibold" data-testid="pose-fps">{perf ? `${perf.inputFps} / ${perf.inferenceFps} / ${perf.renderFps}` : "—"}</dd>
              <dt className="text-ink-2">추론 시간 평균 · p95</dt>
              <dd className="tabular font-semibold">{perf && perf.inferredFrames ? `${perf.avgInferenceMs.toFixed(1)} · ${perf.p95InferenceMs.toFixed(1)} ms` : "—"}</dd>
              <dt className="text-ink-2">버린 프레임(처리 중)</dt>
              <dd className="tabular font-semibold">{perf ? perf.droppedBusy : "—"}</dd>
              <dt className="text-ink-2">모델 로드 · 초기화</dt>
              <dd className="tabular font-semibold">{info ? `${info.modelFetchMs.toFixed(0)} · ${info.initMs.toFixed(0)} ms` : "—"}</dd>
              <dt className="text-ink-2">첫 추론까지</dt>
              <dd className="tabular font-semibold">{perf?.firstInferenceMs != null ? `${perf.firstInferenceMs.toFixed(0)} ms` : "—"}</dd>
            </dl>
            {info?.gpuFallbackReason ? <p className="mt-2 text-[12px] text-ink-2">GPU/Worker 전환 사유: {info.gpuFallbackReason}</p> : null}
            <p className="mt-2 text-[12px] text-ink-3">SDK @mediapipe/tasks-vision {POSE_SDK_VERSION} · 체크섬 {info ? info.modelChecksum.slice(0, 12) : "—"}…</p>
          </Panel>

          {recordingSlot ? (
            <RecordingSlotHost
              render={recordingSlot}
              ctx={{
            onFrame: registerFrame,
            onSegmentChange: registerSegment,
            cameraLive,
            modelReady,
            perf: pose.perfSnapshot,
            durations: pose.allDurations,
            engine: info,
            capture,
            stopAll,
            live,
              }}
            />
          ) : null}
        </div>
      </div>

      {showInspector ? (
        <Panel
          title="Landmark Inspector"
          description="실제 모델이 반환한 좌표(초당 4회 갱신). 원본 값이며 화면 표시용 보정 전 값입니다."
          action={
            <Select
              value={coordKind}
              onChange={(e) => setCoordKind(e.target.value as "normalized" | "world")}
              options={[
                { value: "normalized", label: "Normalized (이미지 기준)" },
                { value: "world", label: "World (모델 추정 3D, m)" },
              ]}
            />
          }
        >
          <LandmarkTable live={live} kind={coordKind} />
        </Panel>
      ) : null}
    </div>
  );
}

function LandmarkTable({ live, kind }: { live: LiveFrame | null; kind: "normalized" | "world" }) {
  const rows = live ? live.frame[kind] : null;
  if (!rows) return <p className="text-sm text-ink-2">{live ? "이 프레임에서 사람이 감지되지 않았습니다." : "추론 결과가 없습니다."}</p>;
  return (
    <div className="max-h-[420px] overflow-auto">
      <table className="w-full text-left text-[12.5px]" data-testid="landmark-inspector">
        <caption className="sr-only">33개 관절 좌표</caption>
        <thead className="sticky top-0 bg-surface text-ink-2">
          <tr>
            {["#", "이름", "x", "y", "z", "visibility", "presence"].map((h) => (
              <th key={h} scope="col" className="px-2 py-1.5">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular divide-y divide-line">
          {rows.map((t, i) => (
            <tr key={i} className={cn(t[3] !== null && t[3] < 0.5 && "text-ink-3")}>
              <td className="px-2 py-1">{i}</td>
              <td className="px-2 py-1 font-mono text-[11.5px]">{POSE_LANDMARK_NAMES[i]}</td>
              <td className="px-2 py-1">{t[0].toFixed(4)}</td>
              <td className="px-2 py-1">{t[1].toFixed(4)}</td>
              <td className="px-2 py-1">{t[2].toFixed(4)}</td>
              <td className="px-2 py-1">{t[3] === null ? "—" : t[3].toFixed(3)}</td>
              <td className="px-2 py-1">{t[4] === null ? "—" : t[4].toFixed(3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
