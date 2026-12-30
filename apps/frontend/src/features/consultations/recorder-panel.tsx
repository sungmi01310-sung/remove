"use client";

import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { AUDIO_UPLOAD_MIME_TYPES } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { consultationApi, putWithProgress, sha256Hex } from "./api";
import { fmtMs, RECORDER_ERROR_TEXT } from "./labels";
import { useAudioRecorder } from "./use-audio-recorder";
import { LiveWaveform } from "./waveform";

const MAX_MS = 15 * 60 * 1000;
const STATE_LABEL = { IDLE: "대기", REQUESTING_PERMISSION: "마이크 권한 요청 중", RECORDING: "녹음 중", PAUSED: "일시정지", STOPPING: "녹음 종료 중", PREVIEW_READY: "미리 듣기 준비", ERROR: "오류" } as const;

/**
 * 상담 녹음(브라우저 MediaRecorder) 또는 녹음 파일 업로드 → 저장소 업로드(진행률·취소) → 서버 검증 → AI 전사 요청.
 * 참여자 전원의 녹음 동의 확인을 먼저 받는다(브라우저 마이크 권한은 참여자 동의가 아님).
 */
export function RecorderPanel({ consultationId, consentOk, onDone }: { consultationId: string; consentOk: boolean; onDone: () => void }) {
  const rec = useAudioRecorder(MAX_MS);
  const [participants, setParticipants] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [phase, setPhase] = useState<"idle" | "uploading" | "verifying" | "requesting" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recording = rec.state === "RECORDING" || rec.state === "PAUSED" || rec.state === "REQUESTING_PERMISSION" || rec.state === "STOPPING";

  const upload = useMutation({
    mutationFn: async (input: { blob: Blob; mimeType: string; durationMs: number }) => {
      setMessage(null);
      setPhase("uploading");
      const created = await consultationApi.createRecording(consultationId);
      const sha256 = await sha256Hex(input.blob);
      const intent = await consultationApi.uploadIntent(created.id, { mimeType: input.mimeType, sizeBytes: input.blob.size, sha256, durationMs: input.durationMs });
      abortRef.current = new AbortController();
      await putWithProgress(intent.uploadUrl, input.blob, input.mimeType, setProgress, abortRef.current.signal);
      setPhase("verifying");
      await consultationApi.finalize(created.id);
      setPhase("requesting");
      await consultationApi.transcribe(created.id, { language: "ko" });
      setPhase("done");
      return created.id;
    },
    onSuccess: () => {
      rec.cancel();
      setFile(null);
      setProgress(null);
      onDone();
    },
    onError: (e: Error) => {
      setPhase("error");
      setMessage(e.message === "UPLOAD_CANCELLED" ? "업로드를 취소했습니다." : "업로드·전사 요청에 실패했습니다. 동의 상태와 파일 형식을 확인해주세요.");
    },
  });

  const canStart = consentOk && participants && !recording && !upload.isPending;
  return (
    <Panel title="상담 녹음" description="녹음은 브라우저 메모리에만 있고, 업로드 전까지 서버로 보내지 않습니다. 새로고침하면 사라집니다." meta={<Badge tone="neutral">AI 전사는 초안 — 치료사 검토 필요</Badge>}>
      <div className="flex flex-col gap-4 p-5" data-testid="recorder-panel" data-state={rec.state}>
        {!consentOk ? <Alert tone="warning" title="환자의 녹음·음성 저장 동의가 없어 녹음할 수 없습니다.">환자가 상담 녹음(A)·음성 저장(C) 동의를 해야 녹음을 시작할 수 있습니다.</Alert> : null}
        <label className="flex items-start gap-2 text-[13px] text-ink">
          <input type="checkbox" checked={participants} onChange={(e) => setParticipants(e.target.checked)} disabled={recording} data-testid="participants-confirmed" />
          <span>상담 참여자 모두에게 녹음 사실을 알리고 동의를 확인했습니다. (브라우저 마이크 허용은 참여자 동의가 아닙니다)</span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void rec.start()} disabled={!canStart || rec.state === "PREVIEW_READY"} data-testid="rec-audio-start">
            녹음 시작
          </Button>
          <Button size="sm" variant="secondary" onClick={rec.pause} disabled={rec.state !== "RECORDING"} data-testid="rec-audio-pause">
            일시정지
          </Button>
          <Button size="sm" variant="secondary" onClick={rec.resume} disabled={rec.state !== "PAUSED"} data-testid="rec-audio-resume">
            재개
          </Button>
          <Button size="sm" variant="secondary" onClick={rec.stop} disabled={rec.state !== "RECORDING" && rec.state !== "PAUSED"} data-testid="rec-audio-stop">
            녹음 종료
          </Button>
          <Button size="sm" variant="secondary" onClick={rec.cancel} disabled={rec.state === "IDLE" || upload.isPending} data-testid="rec-audio-cancel">
            녹음 취소
          </Button>
          <span className="text-[13px] text-ink-2" data-testid="rec-audio-state">{STATE_LABEL[rec.state]}</span>
          <span className="tabular-nums text-[13px] font-semibold" data-testid="rec-audio-elapsed">
            {fmtMs(rec.elapsedMs)} / {fmtMs(MAX_MS)}
          </span>
        </div>
        {rec.state === "RECORDING" || rec.state === "PAUSED" ? <LiveWaveform analyserRef={rec.analyserRef} active={rec.state === "RECORDING"} /> : null}
        {rec.state === "RECORDING" || rec.state === "PAUSED" ? <p className="text-[12px] text-ink-3">녹음 중 화면을 떠나면 녹음이 중단되고 저장되지 않습니다.</p> : null}
        {rec.error ? <Alert tone="warning" title={RECORDER_ERROR_TEXT[rec.error] ?? rec.error} /> : null}
        {rec.result ? (
          <div className="flex flex-col gap-2" data-testid="rec-audio-preview">
            <audio controls src={rec.result.url} className="w-full" />
            <p className="text-[12px] text-ink-3">
              길이 {fmtMs(rec.result.durationMs)} · {rec.result.mimeType} · {(rec.result.blob.size / 1024).toFixed(0)} KB
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => upload.mutate({ blob: rec.result!.blob, mimeType: rec.result!.mimeType, durationMs: rec.result!.durationMs })} disabled={upload.isPending || !consentOk} data-testid="rec-audio-upload">
                업로드 후 AI 전사 요청
              </Button>
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[13px]">
          <span className="text-ink-2">또는 녹음 파일 업로드:</span>
          <input type="file" accept={AUDIO_UPLOAD_MIME_TYPES.join(",")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={recording || upload.isPending} data-testid="audio-file-input" />
          <Button
            size="sm"
            variant="secondary"
            disabled={!file || !participants || !consentOk || upload.isPending}
            onClick={() => file && upload.mutate({ blob: file, mimeType: (AUDIO_UPLOAD_MIME_TYPES as readonly string[]).includes(file.type) ? file.type : "audio/wav", durationMs: 0 })}
            data-testid="audio-file-upload"
          >
            파일 업로드 후 전사 요청
          </Button>
        </div>
        {upload.isPending ? (
          <div className="flex items-center gap-3 text-[13px]" data-testid="upload-status">
            <span>{phase === "uploading" ? `업로드 중 ${progress === null ? "" : `${Math.round(progress * 100)}%`}` : phase === "verifying" ? "서버 검증 중" : "AI 전사 요청 중"}</span>
            {phase === "uploading" ? (
              <Button size="sm" variant="secondary" onClick={() => abortRef.current?.abort()}>
                업로드 취소
              </Button>
            ) : null}
          </div>
        ) : null}
        {message ? <Alert tone="danger" title={message} /> : null}
      </div>
    </Panel>
  );
}
