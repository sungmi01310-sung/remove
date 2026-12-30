"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { SPEAKER_LABELS, type CriticalSpan, type SegmentChange, type SpeakerLabel, type TranscriptSegmentView, type TranscriptView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { consultationApi, consultationKeys } from "./api";
import { CRITICAL_LABEL, FLAG_LABEL, fmtMs, QUALITY_LABEL, REVIEW_LABEL, SPEAKER_LABEL } from "./labels";

/** 중요 표현을 표시(확인할 영역 — 틀렸다는 뜻이 아니며 자동으로 고치지 않음) */
function Highlighted({ text, spans }: { text: string; spans: CriticalSpan[] }) {
  if (!spans.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let i = 0;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    if (s.start < i || s.end > text.length) continue;
    if (s.start > i) parts.push(text.slice(i, s.start));
    parts.push(
      <mark key={`${s.start}-${s.category}`} className="rounded bg-[#FFF2C2] px-0.5" title={CRITICAL_LABEL[s.category]} data-critical={s.category}>
        {text.slice(s.start, s.end)}
      </mark>,
    );
    i = s.end;
  }
  if (i < text.length) parts.push(text.slice(i));
  return <>{parts}</>;
}

/**
 * 전사 검토 편집기: 음성 재생(Seek·속도) ↔ 세그먼트 타임라인 연결, 텍스트 수정·화자 수동 지정, 중요 표현 표시, Revision 이력, 검토 확정.
 * AI 원문은 그대로 보존되고(수정은 Revision), 확정 전 전사는 초안이다. 진단·처방·치료 계획 변경 기능은 없다.
 */
export function TranscriptEditor({ transcriptId, recordingId, audioAvailable }: { transcriptId: string; recordingId: string; audioAvailable: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const tq = useQuery({ queryKey: consultationKeys.transcript(orgId, transcriptId), queryFn: () => consultationApi.transcript(transcriptId) });
  const rq = useQuery({ queryKey: consultationKeys.revisions(orgId, transcriptId), queryFn: () => consultationApi.revisions(transcriptId) });
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [current, setCurrent] = useState(0);
  const [rate, setRate] = useState(1);
  const [drafts, setDrafts] = useState<Record<number, { text?: string; speakerLabel?: SpeakerLabel }>>({});
  const [confirmCritical, setConfirmCritical] = useState(false);

  // 원본 음성: 인증 스트림 → Blob URL(화면을 떠나면 해제)
  useEffect(() => {
    if (!audioAvailable) return;
    const ac = new AbortController();
    let url: string | null = null;
    consultationApi.audioBlobUrl(recordingId, ac.signal).then(
      (u) => {
        url = u;
        setAudioUrl(u);
      },
      (e: Error) => !ac.signal.aborted && setAudioError(e.message),
    );
    return () => {
      ac.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [audioAvailable, recordingId]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate, audioUrl]);

  const t = tq.data;
  const refresh = (v: TranscriptView) => {
    qc.setQueryData(consultationKeys.transcript(orgId, transcriptId), v);
    void qc.invalidateQueries({ queryKey: consultationKeys.revisions(orgId, transcriptId) });
    setDrafts({});
  };
  const save = useMutation({
    mutationFn: async () => {
      const changes: SegmentChange[] = Object.entries(drafts).map(([k, v]) => ({ segmentIndex: Number(k), ...v }));
      const textOnly = changes.every((c) => c.text !== undefined && c.speakerLabel === undefined);
      return consultationApi.revise(transcriptId, { baseRevision: t!.currentRevision, revisionType: textOnly ? "TEXT_CORRECTION" : "SPEAKER_LABEL_UPDATE", changes });
    },
    onSuccess: (v) => {
      refresh(v);
      toast.success("수정 내용을 새 Revision으로 저장했습니다.");
    },
    onError: (e: Error & { code?: string }) => toast.error(e.code === "RESOURCE_CONFLICT" ? "다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요." : "저장하지 못했습니다."),
  });
  const finalize = useMutation({
    mutationFn: () => consultationApi.finalizeTranscript(transcriptId, t!.currentRevision),
    onSuccess: (v) => {
      refresh(v);
      toast.success("검토를 확정했습니다.");
    },
    onError: () => toast.error("확정하지 못했습니다. 새로고침 후 다시 시도해주세요."),
  });

  const activeIndex = useMemo(() => {
    if (!t) return -1;
    const ms = current * 1000;
    return t.segments.findIndex((s) => ms >= s.startMs && ms < s.endMs);
  }, [current, t]);

  if (tq.isError) return <Alert tone="danger" title="전사를 불러오지 못했습니다(동의·권한을 확인해주세요)." />;
  if (!t) return <p className="text-sm text-ink-3">전사 불러오는 중…</p>;
  const finalized = t.reviewStatus === "FINALIZED";
  const dirty = Object.keys(drafts).length > 0;
  const criticalCount = t.segments.reduce((n, s) => n + s.criticalSpans.length, 0);

  const seek = (s: TranscriptSegmentView) => {
    const a = audioRef.current;
    if (!a || !audioUrl) return;
    a.currentTime = s.startMs / 1000;
    void a.play().catch(() => undefined);
  };

  return (
    <Panel
      title="전사 검토"
      description="AI가 만든 전사 초안입니다. 원본 음성을 들으며 확인·수정한 뒤 확정하세요. 확정 전 내용은 상담 기록이 아닙니다."
      meta={
        <span className="flex flex-wrap gap-2">
          <span data-testid="transcript-review-status"><Badge tone={finalized ? "success" : "warning"}>{REVIEW_LABEL[t.reviewStatus]}</Badge></span>
          {t.qualityStatus ? <Badge tone={t.qualityStatus === "VALID" ? "neutral" : "warning"}>{QUALITY_LABEL[t.qualityStatus]}</Badge> : null}
          <Badge tone="neutral">
            {t.modelId} · Revision {t.currentRevision}
          </Badge>
        </span>
      }
    >
      <div className="flex flex-col gap-4 p-5" data-testid="transcript-editor">
        {t.qualityFlags.length ? (
          <p className="text-[12px] text-ink-2" data-testid="transcript-flags">
            품질 표시: {t.qualityFlags.map((f) => FLAG_LABEL[f] ?? f).join(" · ")} — 모델·신호 지표에 따른 표시이며 내용의 정확성을 보장하지 않습니다.
          </p>
        ) : null}
        <div className="flex flex-col gap-2" data-testid="audio-player">
          {audioAvailable ? (
            audioUrl ? (
              <>
                <audio ref={audioRef} controls src={audioUrl} onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)} className="w-full" data-testid="transcript-audio" />
                <label className="flex items-center gap-2 text-[12px] text-ink-2">
                  재생 속도
                  <select value={rate} onChange={(e) => setRate(Number(e.target.value))} className="rounded border border-line px-1 py-0.5">
                    {[0.75, 1, 1.25, 1.5].map((r) => (
                      <option key={r} value={r}>
                        {r}x
                      </option>
                    ))}
                  </select>
                  <span className="tabular-nums" data-testid="audio-current-time">현재 {fmtMs(current * 1000)}</span>
                </label>
              </>
            ) : (
              <p className="text-[13px] text-ink-3">{audioError ? "원본 음성을 불러오지 못했습니다(동의 또는 보관 기간을 확인해주세요)." : "원본 음성 불러오는 중…"}</p>
            )
          ) : (
            <p className="text-[13px] text-ink-3">원본 음성이 없어 재생할 수 없습니다(삭제·보관 만료). 시간 정보만 표시합니다.</p>
          )}
        </div>
        {t.segments.length === 0 ? <Alert tone="info" title="인식된 발화가 없습니다(음성 없음 또는 무음)." /> : null}
        <ol className="flex flex-col divide-y divide-line" data-testid="transcript-segments">
          {t.segments.map((s) => {
            const d = drafts[s.segmentIndex];
            const text = d?.text ?? s.text;
            const speaker = d?.speakerLabel ?? s.speakerLabel;
            return (
              <li key={s.segmentIndex} className={`flex flex-col gap-1.5 py-3 ${activeIndex === s.segmentIndex ? "bg-[#EEF4FF]" : ""}`} data-testid={`segment-${s.segmentIndex}`} data-active={activeIndex === s.segmentIndex}>
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <button type="button" className="tabular-nums font-semibold text-primary hover:underline disabled:text-ink-3" onClick={() => seek(s)} disabled={!audioUrl} data-testid={`segment-seek-${s.segmentIndex}`}>
                    {fmtMs(s.startMs)} – {fmtMs(s.endMs)}
                  </button>
                  <select
                    value={speaker}
                    disabled={finalized}
                    onChange={(e) => setDrafts((p) => ({ ...p, [s.segmentIndex]: { ...p[s.segmentIndex], speakerLabel: e.target.value as SpeakerLabel } }))}
                    className="rounded border border-line px-1 py-0.5"
                    aria-label="화자"
                    data-testid={`segment-speaker-${s.segmentIndex}`}
                  >
                    {SPEAKER_LABELS.map((l) => (
                      <option key={l} value={l}>
                        {SPEAKER_LABEL[l]}
                      </option>
                    ))}
                  </select>
                  {s.edited ? <Badge tone="info">수정됨</Badge> : null}
                  {s.qualityFlags.filter((f) => f !== "CRITICAL_TERM_REVIEW_REQUIRED").map((f) => (
                    <Badge key={f} tone="warning">
                      {FLAG_LABEL[f] ?? f}
                    </Badge>
                  ))}
                  {[...new Set(s.criticalSpans.map((c) => c.category))].map((c) => (
                    <Badge key={c} tone="neutral">
                      확인: {CRITICAL_LABEL[c]}
                    </Badge>
                  ))}
                </div>
                <p className="text-[13px] text-ink-3" data-testid={`segment-ai-${s.segmentIndex}`}>
                  AI 원문: <Highlighted text={s.aiText} spans={s.criticalSpans} />
                </p>
                <textarea
                  value={text}
                  disabled={finalized}
                  onChange={(e) => setDrafts((p) => ({ ...p, [s.segmentIndex]: { ...p[s.segmentIndex], text: e.target.value } }))}
                  rows={2}
                  className="w-full rounded-md border border-line px-2 py-1 text-[14px]"
                  aria-label={`세그먼트 ${s.segmentIndex + 1} 검토 문장`}
                  data-testid={`segment-text-${s.segmentIndex}`}
                />
              </li>
            );
          })}
        </ol>
        {!finalized ? (
          <div className="flex flex-col gap-3 border-t border-line pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => save.mutate()} disabled={!dirty || save.isPending} data-testid="transcript-save">
                수정 저장(새 Revision)
              </Button>
              {dirty ? <span className="text-[12px] text-ink-3">저장하지 않은 수정 {Object.keys(drafts).length}건</span> : null}
            </div>
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" checked={confirmCritical} onChange={(e) => setConfirmCritical(e.target.checked)} data-testid="confirm-critical" />
              <span>원본 음성을 듣고 중요 표현(좌우·숫자·부정·통증·약물 등, 표시 {criticalCount}건)을 확인했습니다.</span>
            </label>
            <div>
              <Button size="sm" variant="primary" onClick={() => finalize.mutate()} disabled={!confirmCritical || dirty || finalize.isPending} data-testid="transcript-finalize">
                검토 확정
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-ink-2" data-testid="transcript-finalized">확정된 검토본입니다(수정 불가). STEP 15 치료 일지 입력으로 사용할 수 있는 상태입니다.</p>
        )}
        {rq.data?.length ? (
          <details className="text-[12px] text-ink-2" data-testid="revision-history">
            <summary className="cursor-pointer">Revision 이력 {rq.data.length}건</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {rq.data.map((r) => (
                <li key={r.id}>
                  v{r.version} · {r.revisionType} · {r.changes.length}개 세그먼트 · {r.editedByName ?? "—"} · {new Date(r.createdAt).toLocaleString("ko-KR")}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Panel>
  );
}
