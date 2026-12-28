"use client";

import { useMemo, useState } from "react";
import type { SoapSection } from "@remove/shared-types";
import { ApprovalPanel } from "@/components/ai/approval-panel";
import { AudioRecorderPanel } from "@/components/ai/audio-recorder-panel";
import { TherapyNoteEditor, type SoapKey } from "@/components/ai/therapy-note-editor";
import { TranscriptViewer } from "@/components/ai/transcript-viewer";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { DemoNotice } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs } from "@/components/ui/tabs";
import { useDemoPlayback } from "@/hooks/use-demo-playback";
import { useMediaQuery } from "@/hooks/use-media-query";
import { toast } from "@/stores/toast-store";
import type { ConsultationRecord, NoteRevision, TherapyNoteRecord } from "@/types/domain";
import { formatDateTime, formatDuration } from "@/utils/format";

const DEMO_ACTOR = "데모 치료사 A1";
const DEMO_AT = "2026-12-28T00:40:00.000Z";

/**
 * 상담 기록 업무 화면: 좌(상담 정보·음성) / 중(원문) / 우(SOAP 편집).
 * 1280px 미만에서는 탭으로 전환해 가독성을 유지한다.
 * 모든 편집·승인·반려는 이 화면의 시연 상태에서만 바뀌며 저장되지 않는다.
 */
export function ConsultationWorkspace({ consultation, note }: { consultation: ConsultationRecord; note: TherapyNoteRecord | null }) {
  const wide = useMediaQuery("(min-width: 1280px)");
  const [tab, setTab] = useState("transcript");
  const [segments, setSegments] = useState(consultation.segments);
  const [sections, setSections] = useState<Record<SoapKey, SoapSection | null>>({
    subjective: note?.subjective ?? null,
    objective: note?.objective ?? null,
    assessment: note?.assessment ?? null,
    plan: note?.plan ?? null,
  });
  const [status, setStatus] = useState(note?.status ?? "DRAFT");
  const [revisions, setRevisions] = useState<NoteRevision[]>(note?.revisions ?? []);
  const [activeEvidence, setActiveEvidence] = useState<string[]>([]);
  const pb = useDemoPlayback(consultation.durationMs ?? 0, { tickMs: 250 });

  const segIndex = useMemo(() => Object.fromEntries(segments.map((s) => [s.id, { index: s.segmentIndex, startMs: s.startOffsetMs }])), [segments]);
  const readOnly = status === "APPROVED" || status === "SUPERSEDED";
  const hasEmpty = Object.values(sections).some((s) => s?.items.some((i) => !i.text.trim()));
  const nextVersion = (revisions.at(-1)?.version ?? 0) + 1;
  const addRevision = (r: Omit<NoteRevision, "version" | "actor" | "at">) => setRevisions((rs) => [...rs, { ...r, version: nextVersion, actor: DEMO_ACTOR, at: DEMO_AT }]);

  const selectEvidence = (ids: string[]) => {
    setActiveEvidence(ids);
    const first = segments.find((s) => s.id === ids[0]);
    if (first) pb.seek(first.startOffsetMs);
    if (!wide && ids.length) setTab("transcript");
  };

  const info = (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="consult-info" className="rounded-lg border border-line bg-surface p-4">
        <h2 id="consult-info" className="text-[15px] font-bold text-navy">상담 정보</h2>
        <dl className="mt-3 grid grid-cols-[88px_minmax(0,1fr)] gap-y-2 text-sm">
          <dt className="text-ink-2">환자</dt><dd className="font-semibold text-ink">{consultation.patientName} <span className="font-mono text-[12px] font-normal text-ink-2">{consultation.patientCode}</span></dd>
          <dt className="text-ink-2">상담 일시</dt><dd className="tabular text-ink">{formatDateTime(consultation.startedAt ?? consultation.scheduledAt)}</dd>
          <dt className="text-ink-2">담당 치료사</dt><dd className="text-ink">{consultation.therapistName}</dd>
          <dt className="text-ink-2">세션 ID</dt><dd className="font-mono text-[12.5px] text-ink">{consultation.sessionCode}</dd>
          <dt className="text-ink-2">길이</dt><dd className="tabular text-ink">{formatDuration(consultation.durationMs)}</dd>
          <dt className="text-ink-2">녹음 동의</dt><dd>{consultation.audioConsent ? <Badge tone="success" icon={<span aria-hidden>✓</span>}>동의</Badge> : <Badge tone="warning" icon={<span aria-hidden>!</span>}>미동의</Badge>}</dd>
        </dl>
      </section>
      <div className="rounded-lg border border-line bg-surface p-4">
        <AudioRecorderPanel consentGranted={consultation.audioConsent} sttStatus={consultation.sttStatus} durationMs={consultation.durationMs} playheadMs={pb.positionMs} playing={pb.playing} onTogglePlay={() => (pb.playing ? pb.pause() : pb.play())} onSeek={pb.seek} />
      </div>
    </div>
  );

  const transcript = (
    <section aria-labelledby="transcript-title" className="flex min-h-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="transcript-title" className="text-[15px] font-bold text-navy">음성 인식 원문</h2>
        <Badge tone="demo">시연용 작성 원문 (SYNTHETIC)</Badge>
      </div>
      {consultation.sttStatus === "FAILED" ? (
        <Alert tone="danger" title="음성 인식에 실패했습니다">오디오 디코딩 오류(AUDIO_DECODE_FAILED). 재시도는 AI 작업 모니터링에서 가능하도록 설계되어 있습니다(STEP 14). 실패를 완료로 표시하지 않습니다.</Alert>
      ) : (
        <TranscriptViewer
          segments={segments}
          highlightIds={activeEvidence}
          playheadMs={pb.positionMs}
          onSeek={pb.seek}
          onEdit={(id, text) => {
            setSegments((ss) => ss.map((s) => (s.id === id ? { ...s, text, origin: "MANUAL_EDIT" } : s)));
            toast.info("원문을 수정했습니다 (시연)", "수정본은 저장되지 않습니다.");
          }}
          className="max-h-[70dvh]"
        />
      )}
    </section>
  );

  const editor = (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="note-title" className="rounded-lg border border-line bg-surface p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="note-title" className="text-[15px] font-bold text-navy">AI 치료 일지 (SOAP)</h2>
          <StatusBadge kind="note" status={status} />
        </div>
        {note ? (
          <>
            {note.validationWarnings?.length ? (
              <Alert tone="warning" className="mb-4" title="자동 검증 경고">
                <ul>{note.validationWarnings.map((w) => <li key={w.removedText}>[{w.section}] “{w.removedText}” — {w.reason}</li>)}</ul>
              </Alert>
            ) : null}
            <TherapyNoteEditor sections={sections} status={status} aiGenerated={note.aiGenerated} readOnly={readOnly} segmentIndex={segIndex} activeEvidence={activeEvidence} onEvidenceSelect={selectEvidence} onChange={(k, s) => setSections((prev) => ({ ...prev, [k]: s }))} />
            <p className="mt-3 text-[12px] text-ink-3">프롬프트 {note.promptVersion} · 모델 {note.modelVersion}</p>
          </>
        ) : (
          <p className="py-6 text-center text-sm text-ink-2">아직 생성된 초안이 없습니다. 원문 처리가 완료되면 초안 생성(NOTE_GENERATION, STEP 15)이 가능해집니다.</p>
        )}
      </section>
      {note ? (
        <div className="rounded-lg border border-line bg-surface p-4">
          <ApprovalPanel
            status={status}
            revisions={revisions}
            canEdit={!readOnly}
            hasEmptyItems={hasEmpty}
            onRequestReview={() => (setStatus("PENDING_REVIEW"), addRevision({ status: "PENDING_REVIEW", summary: "검토 요청" }), toast.success("검토 요청됨 (시연)"))}
            onApprove={() => (setStatus("APPROVED"), addRevision({ status: "APPROVED", summary: "치료사 확인 후 승인" }), toast.success("승인되었습니다 (시연)", "실제 기록은 저장되지 않습니다."))}
            onReject={(reason) => (setStatus("REJECTED"), addRevision({ status: "REJECTED", summary: `반려: ${reason}` }), toast.info("반려되었습니다 (시연)"))}
          />
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <DemoNotice>가상의 상담 원문과 미리 작성된 AI 초안 예시입니다. 실제 음성 인식(STEP 14)·LLM(STEP 15)을 호출하지 않으며, 편집·승인 결과는 저장되지 않습니다.</DemoNotice>
      {wide ? (
        <div className="grid grid-cols-[300px_minmax(0,1fr)_minmax(0,1.15fr)] items-start gap-5">
          {info}
          <div className="sticky top-20">{transcript}</div>
          {editor}
        </div>
      ) : (
        <Tabs
          ariaLabel="상담 기록 영역"
          value={tab}
          onValueChange={setTab}
          items={[
            { id: "info", label: "상담·음성" },
            { id: "transcript", label: "원문" },
            { id: "note", label: "치료 일지", meta: <StatusBadge kind="note" status={status} className="hidden sm:inline-flex" /> },
          ]}
        >
          {(id) => (id === "info" ? info : id === "transcript" ? transcript : editor)}
        </Tabs>
      )}
    </div>
  );
}
