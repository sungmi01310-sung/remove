"use client";

import { Mic, Pause, Play, Square, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ProcessingStatus } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PendingBadge } from "@/components/ui/integration-pending";
import { formatDuration } from "@/utils/format";

export type RecorderUiState = "IDLE" | "RECORDING" | "PAUSED" | "STOPPED";

export interface AudioRecorderPanelProps {
  consentGranted: boolean;
  sttStatus: ProcessingStatus;
  /** 원문 길이(ms) — 원문 위치 재생(시연) 범위 */
  durationMs: number | null;
  playheadMs: number;
  playing: boolean;
  onTogglePlay: () => void;
  onSeek: (ms: number) => void;
}

const sttLabel: Record<ProcessingStatus, { text: string; tone: "neutral" | "info" | "success" | "danger" }> = {
  PENDING: { text: "STT 대기", tone: "neutral" },
  PROCESSING: { text: "STT 처리 중", tone: "info" },
  COMPLETED: { text: "STT 완료 (시연 원문)", tone: "success" },
  FAILED: { text: "STT 실패", tone: "danger" },
};

/**
 * 상담 음성 영역.
 * - 녹음 버튼은 UI 상태 전이만 시연한다: 마이크를 열지 않고(getUserMedia 미호출) 소리를 저장하지 않는다. 실제 녹음은 STEP 14.
 * - 파일 업로드는 파일 이름·크기만 확인하고 전송하지 않는다.
 * - 재생 컨트롤은 오디오 없이 원문 타임라인 위치를 이동한다(원문 따라가기 시연).
 */
export function AudioRecorderPanel({ consentGranted, sttStatus, durationMs, playheadMs, playing, onTogglePlay, onSeek }: AudioRecorderPanelProps) {
  const [rec, setRec] = useState<RecorderUiState>("IDLE");
  const [elapsed, setElapsed] = useState(0);
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileId = useId();
  const seekId = useId();

  useEffect(() => {
    if (rec !== "RECORDING") return;
    timer.current = setInterval(() => setElapsed((e) => e + 1000), 1000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [rec]);

  const stt = sttLabel[sttStatus];

  return (
    <section aria-labelledby="audio-panel-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="audio-panel-title" className="text-[15px] font-bold text-navy">음성 기록</h2>
        <Badge tone={stt.tone}>{stt.text}</Badge>
      </div>

      {!consentGranted ? (
        <p className="rounded-md border border-[#f6dcb5] bg-warning-50 px-3 py-2 text-[13px] text-[#78350f]">이 환자는 녹음 동의(AUDIO_RECORDING)가 없어 녹음·업로드를 사용할 수 없습니다.</p>
      ) : null}

      <div className="rounded-lg border border-line bg-canvas p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-semibold text-ink">
            녹음 <span className="font-mono text-[11px] text-ink-2">{rec}</span>
          </p>
          <PendingBadge step="STEP 14" />
        </div>
        <p className="tabular mt-2 text-2xl font-bold text-navy" aria-live="off">
          {formatDuration(elapsed)}
        </p>
        <p className="mt-1 text-[12.5px] text-ink-2">시연 모드: 마이크를 사용하지 않으며 소리는 녹음되지 않습니다.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant={rec === "RECORDING" ? "secondary" : "primary"} leadingIcon={<Mic aria-hidden className="size-4" />} disabled={!consentGranted || rec === "RECORDING"} onClick={() => setRec("RECORDING")}>
            {rec === "PAUSED" ? "이어서 녹음" : "녹음 시작"}
          </Button>
          <Button size="sm" variant="secondary" leadingIcon={<Pause aria-hidden className="size-4" />} disabled={rec !== "RECORDING"} onClick={() => setRec("PAUSED")}>
            일시 정지
          </Button>
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Square aria-hidden className="size-4" />}
            disabled={rec === "IDLE" || rec === "STOPPED"}
            onClick={() => {
              setRec("STOPPED");
            }}
          >
            녹음 종료
          </Button>
        </div>
        {rec === "STOPPED" ? <p className="mt-2 text-[12.5px] text-ink-2" role="status">녹음 종료 상태(시연). 실제 파일이 없으므로 STT 요청은 보내지 않습니다.</p> : null}
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor={fileId} className="text-[13px] font-semibold text-ink">음성 파일 업로드</label>
        <label htmlFor={fileId} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-dashed border-line-strong bg-surface px-3 text-sm text-ink-2 hover:border-primary has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
          <Upload aria-hidden className="size-4" />
          {file ? `${file.name} (${(file.size / 1024 / 1024).toFixed(1)}MB)` : "m4a · mp3 · wav 파일 선택"}
          <input
            id={fileId}
            type="file"
            accept="audio/*"
            disabled={!consentGranted}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              setFile(f ? { name: f.name, size: f.size } : null);
            }}
          />
        </label>
        {file ? <p className="text-[12.5px] text-ink-2" role="status">파일은 브라우저에서 선택만 되었고 서버로 전송되지 않았습니다. (업로드 STEP 14)</p> : null}
      </div>

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <p className="text-[13px] font-semibold text-ink">원문 위치 재생</p>
        <div className="flex items-center gap-3">
          <Button size="sm" variant="secondary" onClick={onTogglePlay} disabled={!durationMs} aria-label={playing ? "원문 따라가기 일시 정지" : "원문 따라가기 재생"} leadingIcon={playing ? <Pause aria-hidden className="size-4" /> : <Play aria-hidden className="size-4" />}>
            {playing ? "정지" : "재생"}
          </Button>
          <label htmlFor={seekId} className="sr-only">원문 재생 위치</label>
          <input
            id={seekId}
            type="range"
            min={0}
            max={durationMs ?? 0}
            step={500}
            value={playheadMs}
            disabled={!durationMs}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="h-2 flex-1 accent-primary"
            aria-valuetext={`${formatDuration(playheadMs)} / ${formatDuration(durationMs)}`}
          />
          <span className="tabular w-24 text-right text-[12.5px] text-ink-2">
            {formatDuration(playheadMs)} / {formatDuration(durationMs)}
          </span>
        </div>
        <p className="text-[12px] text-ink-3">오디오 없이 원문 타임라인만 이동합니다(시연).</p>
      </div>
    </section>
  );
}
