"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AnalyzedBodySide, ExerciseCaptureView, FacingDirection, PoseClientStats, PoseFrameRecord, PoseSessionView, PostureCaptureView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { newRequestId } from "@/features/rehab/use-org";
import { poseApi } from "../api/pose-sessions.api";
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_RECORDING_CONFIG, POSE_SDK_VERSION } from "../constants/pose-config";
import { LandmarkCollector } from "../services/landmark-collector";
import { LandmarkUploader, type UploaderState } from "../services/landmark-uploader";
import type { RecordingSlotContext } from "./pose-workbench";
import { GAIT_RECORDING_FPS } from "@/features/gait-analysis/labels";
import type { GaitProtocol } from "@/features/gait-analysis/gait-setup";

type RecState = "IDLE" | "STARTING" | "RECORDING" | "FINISHING" | "COMPLETED" | "CANCELLED" | "FAILED";

interface ViewStats {
  elapsedMs: number;
  recordedFrames: number;
  sentBatches: number;
  pendingBatches: number;
  serverStoredFrames: number;
  uploader: UploaderState;
  sentBytes: number;
}

const ERROR_TEXT: Record<string, string> = {
  CONSENT_REQUIRED: "필요한 동의가 없어 기록할 수 없습니다.",
  POSE_SESSION_LIMIT: "동시에 진행할 수 있는 기록 수를 초과했습니다. 진행 중인 기록을 먼저 끝내 주세요.",
  POSE_MODEL_UNVERIFIED: "확인되지 않은 모델로는 기록할 수 없습니다.",
  POSE_SESSION_NOT_ACTIVE: "기록 세션이 종료되었습니다(시간 초과 또는 동의 철회).",
  STORAGE_UNAVAILABLE: "저장소를 일시적으로 사용할 수 없습니다.",
  PATIENT_INACTIVE: "현재 관리 상태가 아닌 환자는 기록할 수 없습니다.",
  NETWORK_ERROR: "네트워크 연결을 확인해 주세요.",
  REQUEST_TIMEOUT: "서버 응답 시간이 초과되었습니다.",
};
const errorText = (code: string | undefined) => (code && ERROR_TEXT[code]) || "기록 요청을 처리하지 못했습니다.";

const p95 = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)]!;
};
const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * 좌표 기록 패널(서버 저장). 좌표 저장 동의(C)가 있을 때만 시작할 수 있다.
 * - 추론 프레임 중 기록 FPS로 샘플링해 배치로 보낸다(프레임마다 요청하지 않음). 원본 영상은 보내지 않는다.
 * - 동의 철회·카메라 종료·페이지 이탈·로그아웃(언마운트) 시 수집·업로드를 즉시 멈춘다.
 * - 성능 값은 이 브라우저가 측정한 값(CLIENT_REPORTED)으로 저장한다.
 */
export function PoseRecordingPanel({
  ctx,
  patientId,
  canRecord,
  cameraAllowed,
  onActiveChange,
  onSessionDone,
  exerciseMode = false,
  exercise,
  gait = null,
  onRecordingSession,
  onRecordedFrame,
}: {
  /** STEP 13: 기록 중인 세션 ID 알림(기록 중이 아니면 null) — 실시간 분석 패널이 사용 */
  onRecordingSession?: (sessionId: string | null) => void;
  /** STEP 13: 기록 대상 프레임을 실시간 분석에도 전달(동의·사용자 선택 시에만 패널이 전송). 기존 배치 저장은 그대로 */
  onRecordedFrame?: (f: PoseFrameRecord) => void;
  /** STEP 12 보행 기록: 촬영 프로토콜(촬영 방향·진행 방향·보행 모드)을 세션에 저장, 30 FPS로 기록 */
  gait?: GaitProtocol | null;
  ctx: RecordingSlotContext;
  /** STEP 10 운동 촬영 모드: 운동·측면·촬영 방향을 선택해야 기록할 수 있다(세션에 저장 → 서버가 분석 정의 결정) */
  exerciseMode?: boolean;
  exercise?: { exerciseTemplateId: string; analyzedBodySide: AnalyzedBodySide; captureView: ExerciseCaptureView } | null;
  /** 치료사가 담당 환자를 기록할 때 */
  patientId?: string;
  /** 좌표 저장 동의(C) */
  canRecord: boolean;
  /** 카메라·AI 처리 동의(A·B) */
  cameraAllowed: boolean;
  onActiveChange: (active: boolean) => void;
  onSessionDone?: (s: PoseSessionView) => void;
}) {
  const [state, setState] = useState<RecState>("IDLE");
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [session, setSession] = useState<PoseSessionView | null>(null);
  const [stats, setStats] = useState<ViewStats | null>(null);
  // STEP 09 촬영 프로토콜(사용자 선택 — 서버가 FRONT/SIDE를 가정하지 않음)
  const [captureView, setCaptureView] = useState<PostureCaptureView>("UNKNOWN");
  const [facing, setFacing] = useState<FacingDirection>("UNKNOWN");
  // 운동 촬영 모드에서는 운동 선택에 따른 촬영 방향을 쓴다(사용자가 고른 운동·측면 조합)
  const effectiveView: PostureCaptureView | "BACK" = gait ? gait.captureView : exerciseMode ? (exercise?.captureView ?? "UNKNOWN") : captureView;
  const recordingFps = gait ? GAIT_RECORDING_FPS : POSE_RECORDING_CONFIG.recordingFps;
  const collectorRef = useRef<LandmarkCollector | null>(null);
  const uploaderRef = useRef<LandmarkUploader | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const stateRef = useRef<RecState>("IDLE");
  const startPerfRef = useRef(0);
  const startSnapRef = useRef<{ inferred: number; detected: number; dropped: number; durationsLen: number } | null>(null);
  const renderSamplesRef = useRef<number[]>([]);
  const timeRef = useRef<{ startRaw: number | null; lastRaw: number | null; base: number; index: number; segments: number }>({ startRaw: null, lastRaw: null, base: 0, index: 0, segments: 1 });
  const ctxRef = useRef(ctx);
  const tapRef = useRef(onRecordedFrame);
  useLayoutEffect(() => {
    ctxRef.current = ctx;
    tapRef.current = onRecordedFrame;
  });

  const setRec = useCallback(
    (s: RecState) => {
      stateRef.current = s;
      setState(s);
      onActiveChange(s === "STARTING" || s === "RECORDING" || s === "FINISHING");
      onRecordingSession?.(s === "RECORDING" ? sessionIdRef.current : null);
    },
    [onActiveChange, onRecordingSession],
  );

  const refreshStats = useCallback(() => {
    const c = collectorRef.current;
    const u = uploaderRef.current;
    if (!c || !u) return;
    setStats({
      elapsedMs: performance.now() - startPerfRef.current,
      recordedFrames: c.recordedFrames,
      sentBatches: u.sentBatches,
      pendingBatches: u.pendingCount,
      serverStoredFrames: u.serverStoredFrames,
      uploader: u.state,
      sentBytes: u.sentBytes,
    });
  }, []);

  /** 수집·업로드 중단 + 버퍼 폐기(브라우저 저장소에 남기지 않음) */
  const teardown = useCallback(() => {
    ctxRef.current.onFrame(null);
    ctxRef.current.onSegmentChange(null);
    uploaderRef.current?.stop();
    collectorRef.current?.discard();
  }, []);

  const clientStats = useCallback((): PoseClientStats => {
    const perf = ctxRef.current.perf();
    const start = startSnapRef.current ?? { inferred: 0, detected: 0, dropped: 0, durationsLen: 0 };
    const durations = ctxRef.current.durations().slice(start.durationsLen);
    const elapsedSec = Math.max(0.001, (performance.now() - startPerfRef.current) / 1000);
    const inferred = Math.max(0, perf.inferredFrames - start.inferred);
    const renders = renderSamplesRef.current;
    return {
      inferenceFrameCount: inferred,
      detectedFrameCount: Math.max(0, perf.detectedFrames - start.detected),
      droppedFrameCount: Math.max(0, perf.droppedBusy - start.dropped),
      recordedFrameCount: collectorRef.current?.recordedFrames ?? 0,
      averageInferenceFps: r1(inferred / elapsedSec),
      averageInferenceDurationMs: r1(durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0),
      p95InferenceDurationMs: r1(p95(durations)),
      averageRenderFps: r1(renders.length ? renders.reduce((a, b) => a + b, 0) / renders.length : 0),
      segmentCount: timeRef.current.segments,
    };
  }, []);

  const finish = useCallback(
    async (reasonWarning?: string) => {
      const id = sessionIdRef.current;
      const c = collectorRef.current;
      const u = uploaderRef.current;
      if (!id || !c || !u || stateRef.current !== "RECORDING") return;
      if (reasonWarning) setWarning(reasonWarning);
      setRec("FINISHING");
      ctxRef.current.onFrame(null);
      ctxRef.current.onSegmentChange(null);
      c.flush(Number.MAX_SAFE_INTEGER, true);
      const ok = await u.flushAll();
      refreshStats();
      if (!ok) {
        if (u.state === "FAILED_RETRYABLE") {
          setError("일부 좌표 배치를 보내지 못했습니다. 다시 시도하거나 기록을 취소할 수 있습니다.");
          stateRef.current = "RECORDING"; // 재시도 후 다시 완료할 수 있도록
          setState("RECORDING");
          return;
        }
        setError(errorText(u.lastError?.code));
        teardown();
        setRec("FAILED");
        return;
      }
      if (u.sentBatches === 0) {
        // 저장된 좌표가 없으면 완료할 수 없다 → 빈 세션 정리
        await poseApi.cancel(id, "USER_CANCELLED").catch(() => undefined);
        setWarning("기록된 좌표가 없어 기록을 저장하지 않았습니다.");
        teardown();
        setRec("CANCELLED");
        return;
      }
      try {
        const done = await poseApi.complete(id, { lastSequenceNumber: c.lastSequenceNumber, clientStats: clientStats() });
        setSession(done);
        onSessionDone?.(done);
        teardown();
        setRec("COMPLETED");
      } catch (e) {
        setError(errorText((e as { code?: string }).code));
        teardown();
        setRec("FAILED");
      }
    },
    [clientStats, onSessionDone, refreshStats, setRec, teardown],
  );

  const start = useCallback(async () => {
    const engine = ctxRef.current.engine;
    const capture = ctxRef.current.capture;
    if (!engine || !capture || !ctxRef.current.cameraLive) return;
    setError(null);
    setWarning(null);
    setSession(null);
    setRec("STARTING");
    try {
      const created = await poseApi.create({
        clientRequestId: newRequestId(),
        ...(patientId ? { patientId } : {}),
        captureMode: "WEBCAM",
        model: {
          name: POSE_MODEL_NAME,
          variant: engine.variant,
          version: POSE_MODEL_FILE_VERSION,
          checksum: engine.modelChecksum,
          sdkVersion: POSE_SDK_VERSION,
          delegate: engine.delegate,
          executionPath: engine.executionPath,
        },
        capture,
        recordingFps,
        captureView: effectiveView,
        facingDirection: !gait && (effectiveView === "LEFT_SIDE" || effectiveView === "RIGHT_SIDE") ? facing : "UNKNOWN",
        ...(exerciseMode && exercise ? { exerciseTemplateId: exercise.exerciseTemplateId, analyzedBodySide: exercise.analyzedBodySide } : {}),
        ...(gait ? { walkingDirection: gait.walkingDirection, walkingMode: gait.walkingMode } : {}),
      });
      if (stateRef.current !== "STARTING") {
        // 시작 요청 중 취소·이탈
        await poseApi.cancel(created.id, "USER_CANCELLED").catch(() => undefined);
        return;
      }
      sessionIdRef.current = created.id;
      setSession(created);
      const collector = new LandmarkCollector(
        {
          recordingFps,
          maxBatchFrames: POSE_RECORDING_CONFIG.maxBatchFrames,
          maxBatchIntervalMs: POSE_RECORDING_CONFIG.maxBatchIntervalMs,
          maxPendingBatches: POSE_RECORDING_CONFIG.maxPendingBatches,
        },
        newRequestId,
      );
      const uploader = new LandmarkUploader(collector.pending, {
        send: (b) => poseApi.sendBatch(created.id, b),
        maxRetries: 4,
        baseDelayMs: 500,
        onChange: (u) => {
          refreshStats();
          // 재시도해도 결과가 같은 오류(동의 없음·세션 종료·형식 오류): 기록 중단
          if (u.state === "FATAL" && stateRef.current === "RECORDING") {
            setError(errorText(u.lastError?.code));
            teardown();
            setRec("FAILED");
          }
        },
      });
      collectorRef.current = collector;
      uploaderRef.current = uploader;
      const perf = ctxRef.current.perf();
      startSnapRef.current = { inferred: perf.inferredFrames, detected: perf.detectedFrames, dropped: perf.droppedBusy, durationsLen: ctxRef.current.durations().length };
      renderSamplesRef.current = [];
      timeRef.current = { startRaw: null, lastRaw: null, base: 0, index: 0, segments: 1 };
      startPerfRef.current = performance.now();

      ctxRef.current.onFrame((f: PoseFrameRecord) => {
        const t = timeRef.current;
        // 기록 시작 기준 상대 시간으로 바꾸고, 카메라 변경으로 추론 시계가 초기화돼도 단조 증가하도록 이어 붙인다
        if (t.startRaw === null) t.startRaw = f.relativeTimeMs;
        if (t.lastRaw !== null && f.relativeTimeMs <= t.lastRaw) t.base += t.lastRaw - f.relativeTimeMs + 1;
        t.lastRaw = f.relativeTimeMs;
        const rel = Math.round((f.relativeTimeMs - t.startRaw + t.base) * 10) / 10;
        const frame: PoseFrameRecord = { ...f, frameIndex: t.index++, relativeTimeMs: Math.max(0, rel) };
        tapRef.current?.(frame);
        if (collector.offer(frame) && collector.pending.length > 0) void uploader.kick();
        if (collector.overflow && stateRef.current === "RECORDING") {
          void finish("네트워크 전송이 늦어 버퍼 한도에 도달했습니다. 기록을 자동으로 멈추고 지금까지의 좌표를 저장합니다.");
        }
      });
      ctxRef.current.onSegmentChange(() => {
        const t = timeRef.current;
        collector.newSegment(t.lastRaw !== null && t.startRaw !== null ? t.lastRaw - t.startRaw + t.base : 0);
        t.segments++;
        void uploader.kick();
      });
      setRec("RECORDING");
      refreshStats();
    } catch (e) {
      setError(errorText((e as { code?: string }).code));
      setRec("IDLE");
    }
  }, [effectiveView, exercise, exerciseMode, facing, finish, gait, patientId, recordingFps, refreshStats, setRec, teardown]);

  const cancel = useCallback(async () => {
    const id = sessionIdRef.current;
    const prev = stateRef.current;
    teardown();
    setRec("CANCELLED");
    if (id && (prev === "RECORDING" || prev === "FINISHING")) {
      try {
        setSession(await poseApi.cancel(id, "USER_CANCELLED"));
      } catch {
        // 실패해도 서버 정리 배치가 만료 처리한다
      }
    }
  }, [setRec, teardown]);

  const retryUpload = useCallback(async () => {
    setError(null);
    await uploaderRef.current?.retry();
    refreshStats();
  }, [refreshStats]);

  // 경과 시간·렌더 FPS 샘플(1초), 최대 기록 시간 도달 시 자동 완료
  useEffect(() => {
    if (state !== "RECORDING") return;
    const timer = setInterval(() => {
      renderSamplesRef.current.push(ctxRef.current.perf().renderFps);
      refreshStats();
      if (performance.now() - startPerfRef.current >= POSE_RECORDING_CONFIG.maxSessionSeconds * 1000) void finish("최대 기록 시간에 도달해 기록을 자동으로 완료했습니다.");
    }, 1000);
    return () => clearInterval(timer);
  }, [finish, refreshStats, state]);

  // 카메라가 꺼지면(장치 분리·권한 회수) 지금까지의 좌표를 저장하고 완료
  useEffect(() => {
    if (state === "RECORDING" && !ctx.cameraLive) queueMicrotask(() => void finish("카메라가 꺼져 기록을 완료했습니다."));
  }, [ctx.cameraLive, finish, state]);

  // 좌표 저장 동의(C) 철회: 서버가 진행 중 세션을 중단하므로 수집·업로드를 즉시 멈추고 버퍼를 버린다
  useEffect(() => {
    if (!canRecord && (stateRef.current === "RECORDING" || stateRef.current === "FINISHING" || stateRef.current === "STARTING")) {
      teardown();
      queueMicrotask(() => {
        setWarning("좌표 저장 동의가 철회되어 기록을 중단했습니다.");
        setRec("CANCELLED");
      });
    }
  }, [canRecord, setRec, teardown]);

  // 카메라·AI 처리 동의(A·B) 철회: 카메라·추론까지 중지
  useEffect(() => {
    if (!cameraAllowed) {
      if (stateRef.current === "RECORDING" || stateRef.current === "FINISHING" || stateRef.current === "STARTING") {
        const id = sessionIdRef.current;
        teardown();
        queueMicrotask(() => setRec("CANCELLED"));
        if (id) void poseApi.cancel(id, "CONSENT_REVOKED").catch(() => undefined);
      }
      ctxRef.current.stopAll();
    }
  }, [cameraAllowed, setRec, teardown]);

  // 언마운트(페이지 이탈·로그아웃·기관 전환): 진행 중 기록 취소
  useEffect(
    () => () => {
      const id = sessionIdRef.current;
      const s = stateRef.current;
      uploaderRef.current?.stop();
      collectorRef.current?.discard();
      if (id && (s === "RECORDING" || s === "FINISHING" || s === "STARTING")) void poseApi.cancel(id, "PAGE_CLOSED").catch(() => undefined);
    },
    [],
  );

  const active = state === "STARTING" || state === "RECORDING" || state === "FINISHING";
  const ready = ctx.cameraLive && ctx.modelReady && Boolean(ctx.engine) && (!exerciseMode || Boolean(exercise));
  return (
    <Panel title="좌표 기록" description="관절 좌표(숫자)만 서버에 저장합니다. 영상은 저장하지 않습니다.">
      <div className="flex flex-col gap-3" data-testid="pose-recording" data-state={state}>
        {!canRecord ? <Alert tone="info" title="좌표 저장 동의(C)가 없어 화면 미리보기만 가능합니다." /> : null}
        {error ? <Alert tone="danger" title={error} /> : null}
        {warning ? <Alert tone="warning" title={warning} /> : null}
        <div className="grid gap-2 sm:grid-cols-2">
          {exerciseMode || gait ? null : (
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            촬영 방향(자세 분석 기준)
            <Select
              data-testid="capture-view"
              value={captureView}
              disabled={active}
              onChange={(e) => setCaptureView(e.target.value as PostureCaptureView)}
              options={[
                { value: "UNKNOWN", label: "선택 안 함(자세 분석 불가)" },
                { value: "FRONT", label: "정면" },
                { value: "LEFT_SIDE", label: "왼쪽 측면(왼쪽 몸이 카메라 쪽)" },
                { value: "RIGHT_SIDE", label: "오른쪽 측면(오른쪽 몸이 카메라 쪽)" },
              ]}
            />
          </label>
          )}
          {!gait && (effectiveView === "LEFT_SIDE" || effectiveView === "RIGHT_SIDE") ? (
            <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
              대상자가 바라보는 방향(원본 영상 기준)
              <Select
                data-testid="facing-direction"
                value={facing}
                disabled={active}
                onChange={(e) => setFacing(e.target.value as FacingDirection)}
                options={[
                  { value: "UNKNOWN", label: "모름(전후 해석 안 함)" },
                  { value: "IMAGE_RIGHT", label: "영상 오른쪽" },
                  { value: "IMAGE_LEFT", label: "영상 왼쪽" },
                ]}
              />
            </label>
          ) : null}
        </div>
        <p className="text-[12px] text-ink-3">
          카메라를 고정하고 한 사람만, 측정 부위가 모두 보이게 촬영하세요. 비교 측정은 이전과 같은 거리·높이에서 촬영해야 합니다. 화면의 거울 표시는 측정에 영향을 주지 않습니다.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={state === "RECORDING" ? "danger" : state === "COMPLETED" ? "success" : "neutral"}>{STATE_LABEL[state]}</Badge>
          {stats && active ? <span className="text-[13px] tabular-nums text-ink-2">{Math.floor(stats.elapsedMs / 1000)}초 / 최대 {POSE_RECORDING_CONFIG.maxSessionSeconds}초</span> : null}
        </div>
        {stats ? (
          <dl className="grid grid-cols-2 gap-2 text-[13px]" data-testid="pose-recording-stats">
            <dt className="text-ink-3">기록 프레임(기록 FPS {recordingFps})</dt>
            <dd className="tabular-nums" data-testid="rec-frames">{stats.recordedFrames}</dd>
            <dt className="text-ink-3">전송 완료 배치</dt>
            <dd className="tabular-nums" data-testid="rec-sent">{stats.sentBatches}</dd>
            <dt className="text-ink-3">전송 대기 배치</dt>
            <dd className="tabular-nums" data-testid="rec-pending">{stats.pendingBatches}</dd>
            <dt className="text-ink-3">서버 저장 프레임</dt>
            <dd className="tabular-nums" data-testid="rec-stored">{stats.serverStoredFrames}</dd>
            <dt className="text-ink-3">전송 상태</dt>
            <dd>{UPLOADER_LABEL[stats.uploader]}</dd>
          </dl>
        ) : null}
        {session && state === "COMPLETED" ? (
          <p className="text-[13px] text-ink-2" data-testid="rec-completed">
            저장 완료 · 배치 {session.storedBatchCount}개 · 프레임 {session.storedFrameCount}개 · 출처 {session.inferenceSource === "CLIENT_MODEL" ? "브라우저 모델(클라이언트 보고)" : session.inferenceSource}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {state === "RECORDING" ? (
            <>
              <Button onClick={() => void finish()} data-testid="rec-finish">
                기록 완료
              </Button>
              {stats?.uploader === "FAILED_RETRYABLE" ? (
                <Button variant="secondary" onClick={() => void retryUpload()}>
                  전송 다시 시도
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => void cancel()} data-testid="rec-cancel">
                기록 취소(저장 안 함)
              </Button>
            </>
          ) : state === "STARTING" || state === "FINISHING" ? (
            <Button disabled>{state === "STARTING" ? "기록 준비 중…" : "남은 좌표 전송 중…"}</Button>
          ) : (
            <Button onClick={() => void start()} disabled={!canRecord || !ready} data-testid="rec-start">
              기록 시작
            </Button>
          )}
        </div>
        {!ready && !active ? <p className="text-[12px] text-ink-3">{exerciseMode && !exercise ? "운동·측정 측면·촬영 방향을 먼저 선택하세요." : "카메라를 켜고 모델이 준비되면 기록할 수 있습니다."}</p> : null}
      </div>
    </Panel>
  );
}

const STATE_LABEL: Record<RecState, string> = {
  IDLE: "기록 안 함",
  STARTING: "기록 준비 중",
  RECORDING: "기록 중",
  FINISHING: "전송 마무리 중",
  COMPLETED: "기록 완료",
  CANCELLED: "기록 중단",
  FAILED: "기록 실패",
};

const UPLOADER_LABEL: Record<UploaderState, string> = {
  IDLE: "대기",
  SENDING: "전송 중",
  BACKOFF: "재시도 대기",
  FAILED_RETRYABLE: "전송 실패(재시도 가능)",
  FATAL: "전송 중단",
};
