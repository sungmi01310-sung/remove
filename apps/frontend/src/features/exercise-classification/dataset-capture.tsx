"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { CLASSIFICATION_CLASSES, type PoseFrameRecord } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_SDK_VERSION } from "@/features/pose-estimation/constants/pose-config";
import { PoseWorkbench, type RecordingSlotContext } from "@/features/pose-estimation/components/pose-workbench";
import { CLASS_LABEL } from "./labels";

/** 브라우저에서 내보내는 개발용 Landmark 파일 형식(ai-server training/.../importers.py가 읽음) */
export const DEV_EXPORT_FORMAT = "remove-dev-landmarks/1";
export const devCaptureEnabled = () => process.env.NEXT_PUBLIC_ENABLE_DEV_DATASET_CAPTURE === "1";

export interface DevCaptureMeta {
  pseudonymousParticipantId: string;
  recordingId: string;
  label: string;
  bodySide: string;
  captureView: string;
  source: "CONSENTED_DEMO" | "LICENSED_PUBLIC_DATASET";
  consentReference: string;
  licenseReference: string;
}

const PSEUDO = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

/** 메타데이터 검증 — 이름·이메일·전화번호 같은 식별 정보는 받지 않고 가명 ID 형식만 허용 */
export function validateDevMeta(m: DevCaptureMeta): string[] {
  const e: string[] = [];
  if (!PSEUDO.test(m.pseudonymousParticipantId)) e.push("가명 참여자 ID는 영문 대문자·숫자·하이픈 3~32자(이름·연락처 금지)");
  if (!PSEUDO.test(m.recordingId)) e.push("Recording ID는 영문 대문자·숫자·하이픈 3~32자");
  if (![...CLASSIFICATION_CLASSES, "UNKNOWN_EVAL"].includes(m.label)) e.push("라벨을 선택하세요");
  if (m.source === "CONSENTED_DEMO" && !m.consentReference.trim()) e.push("모델 학습용 별도 동의 기록 ID가 필요합니다(STEP 08 카메라·좌표 동의는 학습 동의가 아님)");
  if (m.source === "LICENSED_PUBLIC_DATASET" && !m.licenseReference.trim()) e.push("데이터셋 라이선스 참조가 필요합니다");
  return e;
}

/** 내보내기 파일 생성(순수 함수 — 테스트 대상). 좌표만, 영상·이미지 없음 */
export function buildDevExport(meta: DevCaptureMeta, frames: Array<PoseFrameRecord & { segmentIndex: number }>, model: { variant: string; checksum: string }, active: { start: number | null; end: number | null }) {
  return {
    format: DEV_EXPORT_FORMAT,
    metadata: {
      pseudonymousParticipantId: meta.pseudonymousParticipantId,
      recordingId: meta.recordingId,
      source: meta.source,
      label: meta.label,
      bodySide: meta.bodySide,
      captureView: meta.captureView,
      captureProtocol: "STEP11_BROWSER_EXPORT_1",
      captureTimestamp: new Date().toISOString(),
      modelName: POSE_MODEL_NAME,
      modelVersion: `${model.variant}:${POSE_MODEL_FILE_VERSION}:${model.checksum.slice(0, 12)}:sdk-${POSE_SDK_VERSION}`,
      consentReference: meta.source === "CONSENTED_DEMO" ? meta.consentReference.trim() : null,
      licenseReference: meta.source === "LICENSED_PUBLIC_DATASET" ? meta.licenseReference.trim() : null,
      activeStartMs: active.start,
      activeEndMs: active.end,
    },
    frames: frames.map((f) => ({ ...f, world: null })),
  };
}

/**
 * 개발자 전용 학습 데이터 수집(방법 B). 환자용 기록 화면과 분리되어 있고 서버로 아무것도 보내지 않는다.
 * 브라우저 MediaPipe 추론 결과를 메모리에 모은 뒤 개발자 PC에 JSON 파일로 저장한다 → `dataset:import-landmarks`로 가져온다.
 * 공개 저장소에 좌표 파일을 올리지 않는다(datasets/local은 .gitignore).
 */
export function DatasetCapture() {
  const [meta, setMeta] = useState<DevCaptureMeta>({ pseudonymousParticipantId: "", recordingId: "", label: "", bodySide: "BOTH", captureView: "FRONT", source: "CONSENTED_DEMO", consentReference: "", licenseReference: "" });
  const [ack, setAck] = useState(false);
  const errors = validateDevMeta(meta);
  return (
    <div className="flex flex-col gap-6">
      <Alert tone="warning" title="개발용 데이터 수집 도구 — 환자 진료 데이터 수집에 사용하지 마세요.">
        모델 학습에 대한 별도 동의를 받은 개발 참여자(또는 라이선스를 확인한 데이터)만 기록합니다. 좌표는 서버로 전송되지 않고 이 PC에 파일로만 저장됩니다.
      </Alert>
      <Panel title="녹화 정보" description="가명 ID만 입력합니다. 이름·연락처·이메일은 입력하지 않습니다.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="dev-capture-meta">
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            가명 참여자 ID
            <Input value={meta.pseudonymousParticipantId} onChange={(e) => setMeta({ ...meta, pseudonymousParticipantId: e.target.value.toUpperCase() })} placeholder="DEV-P001" />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            Recording ID
            <Input value={meta.recordingId} onChange={(e) => setMeta({ ...meta, recordingId: e.target.value.toUpperCase() })} placeholder="DEV-R0001" />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            라벨(수행할 동작)
            <Select value={meta.label} onChange={(e) => setMeta({ ...meta, label: e.target.value })} options={[{ value: "", label: "선택" }, ...CLASSIFICATION_CLASSES.map((c) => ({ value: c, label: CLASS_LABEL[c] })), { value: "UNKNOWN_EVAL", label: "미지원 동작(평가 전용)" }]} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            측면 · 촬영 방향
            <div className="flex gap-2">
              <Select value={meta.bodySide} onChange={(e) => setMeta({ ...meta, bodySide: e.target.value })} options={["BOTH", "LEFT", "RIGHT"].map((v) => ({ value: v, label: v }))} />
              <Select value={meta.captureView} onChange={(e) => setMeta({ ...meta, captureView: e.target.value })} options={["FRONT", "LEFT_SIDE", "RIGHT_SIDE"].map((v) => ({ value: v, label: v }))} />
            </div>
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            데이터 출처
            <Select value={meta.source} onChange={(e) => setMeta({ ...meta, source: e.target.value as DevCaptureMeta["source"] })} options={[{ value: "CONSENTED_DEMO", label: "동의한 개발 참여자" }, { value: "LICENSED_PUBLIC_DATASET", label: "라이선스 확인 공개 데이터" }]} />
          </label>
          {meta.source === "CONSENTED_DEMO" ? (
            <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
              학습 동의 기록 ID
              <Input value={meta.consentReference} onChange={(e) => setMeta({ ...meta, consentReference: e.target.value })} placeholder="TRAIN-CONSENT-2027-001" />
            </label>
          ) : (
            <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
              라이선스 참조
              <Input value={meta.licenseReference} onChange={(e) => setMeta({ ...meta, licenseReference: e.target.value })} placeholder="데이터셋명·버전·라이선스" />
            </label>
          )}
        </div>
        <div className="mt-3">
          <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)} label="기록 대상자의 모델 학습 동의(또는 라이선스)를 확인했고, 이 카메라를 개발 목적으로 사용합니다." />
        </div>
        {errors.length ? (
          <ul className="mt-2 list-disc pl-5 text-[12.5px] text-danger" data-testid="dev-capture-errors">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}
      </Panel>
      <PoseWorkbench
        canStartCamera={ack && errors.length === 0}
        blockedReason="녹화 정보와 동의 확인을 완료하면 카메라를 켤 수 있습니다."
        recordingSlot={(ctx) => <ExportSlot ctx={ctx} meta={meta} enabled={ack && errors.length === 0} />}
      />
    </div>
  );
}

function ExportSlot({ ctx, meta, enabled }: { ctx: RecordingSlotContext; meta: DevCaptureMeta; enabled: boolean }) {
  const framesRef = useRef<Array<PoseFrameRecord & { segmentIndex: number }>>([]);
  const timeRef = useRef<{ start: number | null; segment: number; lastRaw: number | null; base: number }>({ start: null, segment: 0, lastRaw: null, base: 0 });
  const activeRef = useRef<{ start: number | null; end: number | null }>({ start: null, end: null });
  const [count, setCount] = useState(0);
  const [recording, setRecording] = useState(false);
  const [marks, setMarks] = useState<{ start: number | null; end: number | null }>({ start: null, end: null });
  const ctxRef = useRef(ctx);
  useLayoutEffect(() => {
    ctxRef.current = ctx;
  });
  const now = () => {
    const last = framesRef.current.at(-1);
    return last ? last.relativeTimeMs : 0;
  };
  const start = useCallback(() => {
    framesRef.current = [];
    timeRef.current = { start: null, segment: 0, lastRaw: null, base: 0 };
    activeRef.current = { start: null, end: null };
    setMarks({ start: null, end: null });
    setCount(0);
    ctxRef.current.onFrame((f) => {
      const t = timeRef.current;
      if (t.start === null) t.start = f.relativeTimeMs;
      if (t.lastRaw !== null && f.relativeTimeMs <= t.lastRaw) t.base += t.lastRaw - f.relativeTimeMs + 1;
      t.lastRaw = f.relativeTimeMs;
      framesRef.current.push({ ...f, frameIndex: framesRef.current.length, relativeTimeMs: Math.round((f.relativeTimeMs - t.start + t.base) * 10) / 10, segmentIndex: t.segment });
      if (framesRef.current.length % 10 === 0) setCount(framesRef.current.length);
    });
    ctxRef.current.onSegmentChange(() => {
      timeRef.current.segment += 1;
    });
    setRecording(true);
  }, []);
  const stop = useCallback(() => {
    ctxRef.current.onFrame(null);
    ctxRef.current.onSegmentChange(null);
    setCount(framesRef.current.length);
    setRecording(false);
  }, []);
  const mark = useCallback((which: "start" | "end") => {
    activeRef.current = { ...activeRef.current, [which]: now() };
    setMarks({ ...activeRef.current });
  }, []);
  const download = useCallback(() => {
    const engine = ctxRef.current.engine;
    if (!engine || !framesRef.current.length) return;
    const data = buildDevExport(meta, framesRef.current, { variant: engine.variant, checksum: engine.modelChecksum }, activeRef.current);
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${meta.recordingId}.landmarks.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [meta]);
  return (
    <Panel title="좌표 내보내기(로컬 파일)" description="서버 전송 없음. 동작 시작·끝을 표시하면 준비 구간을 학습에서 제외할 수 있습니다.">
      <div className="flex flex-col gap-3" data-testid="dev-capture-export">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={recording ? "danger" : "neutral"}>{recording ? "수집 중" : "대기"}</Badge>
          <span className="text-[13px] tabular-nums">프레임 {count}</span>
          <span className="text-[12px] text-ink-3">
            동작 구간 {marks.start !== null ? `${(marks.start / 1000).toFixed(1)}s` : "—"} ~ {marks.end !== null ? `${(marks.end / 1000).toFixed(1)}s` : "—"}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {recording ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => mark("start")}>
                동작 시작 표시
              </Button>
              <Button size="sm" variant="secondary" onClick={() => mark("end")}>
                동작 끝 표시
              </Button>
              <Button size="sm" onClick={stop}>
                수집 종료
              </Button>
            </>
          ) : (
            <Button size="sm" disabled={!enabled || !ctx.cameraLive || !ctx.modelReady} onClick={start}>
              수집 시작
            </Button>
          )}
          <Button size="sm" variant="secondary" disabled={recording || count === 0} onClick={download}>
            JSON 파일로 저장
          </Button>
        </div>
      </div>
    </Panel>
  );
}
