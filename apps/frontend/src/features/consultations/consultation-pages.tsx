"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { CONSULTATION_AUDIO_CONSENTS, type ConsentType, type ConsultationRecordingView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { rehabApi } from "@/features/rehab/api";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { consultationApi, consultationKeys } from "./api";
import { fmtMs, RECORDING_STATUS_LABEL, STAGE_LABEL } from "./labels";
import { RecorderPanel } from "./recorder-panel";
import { TherapyNotePanel } from "./therapy-note-panel";
import { TranscriptEditor } from "./transcript-editor";

/** 상담 음성 동의(목적별). A 녹음, B 전사 처리(로컬 AI), C 원본 음성 저장, D 전사 텍스트 저장 */
export const AUDIO_CONSENT_ITEMS: Array<{ key: string; type: ConsentType; title: string; description: string }> = [
  { key: "A", type: "AUDIO_RECORDING", title: "상담 녹음", description: "치료사가 상담 내용을 녹음합니다. 상담 참여자 모두에게 녹음 사실을 알려야 합니다." },
  { key: "B", type: "AUDIO_TRANSCRIPTION_PROCESSING", title: "음성 전사(AI 처리)", description: "기관 서버의 음성 인식 모델(Whisper)이 녹음을 텍스트 초안으로 바꿉니다. 외부 음성 인식 서비스로 보내지 않습니다." },
  { key: "C", type: "AUDIO_STORAGE", title: "원본 음성 저장", description: "검토를 위해 원본 음성을 보관 기간 동안 저장합니다. 철회하면 원본 음성이 삭제됩니다." },
  { key: "D", type: "CONSULTATION_TRANSCRIPT_STORAGE", title: "전사 텍스트 저장", description: "AI 전사 초안과 치료사 검토본을 저장합니다." },
  {
    key: "E",
    type: "AI_THERAPY_NOTE_GENERATION",
    title: "AI 치료 일지 초안 작성",
    description: "치료사가 확정한 전사 검토본을 기관 서버의 로컬 언어 모델이 일지(SOAP) 초안으로 정리합니다. 외부 AI 서비스로 보내지 않으며, 초안은 치료사가 검토·확정해야 기록이 됩니다.",
  },
  {
    key: "F",
    type: "AI_COPILOT_RECORD_SYNTHESIS",
    title: "AI 기록 종합 정리",
    description: "담당 치료사가 측정·운동·상담 기록을 기관 서버의 AI로 모아 정리합니다. 외부 AI 서비스로 보내지 않으며, 정리한 내용은 치료사만 봅니다. 철회하면 진행 중인 정리를 멈춥니다.",
  },
];

function useConsentMap(patientId: string | null) {
  const { orgId } = useOrg();
  const q = useQuery({
    queryKey: consultationKeys.consents(orgId, patientId ?? "me"),
    queryFn: () => (patientId ? consultationApi.patientConsents(patientId) : consultationApi.myConsents()),
  });
  const map: Partial<Record<ConsentType, boolean>> = {};
  for (const c of q.data ?? []) map[c.consentType] = c.status === "GRANTED";
  return { q, map };
}

/** 동의 상태(치료사: 읽기 전용, 환자 본인: 동의·철회) */
export function AudioConsentPanel({ patientId, editable }: { patientId: string | null; editable: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const { q, map } = useConsentMap(patientId);
  const change = useMutation({
    mutationFn: ({ type, grant }: { type: ConsentType; grant: boolean }) => (grant ? consultationApi.grant(type) : consultationApi.revoke(type)),
    onSuccess: (list) => qc.setQueryData(consultationKeys.consents(orgId, patientId ?? "me"), list),
    onError: () => toast.error("동의 상태를 변경하지 못했습니다."),
  });
  return (
    <Panel title="상담·AI 기록 동의" description={editable ? "항목별로 동의하거나 철회할 수 있습니다. 실제 의료기관의 법적 요건 충족을 의미하지 않는 프로토타입 문구입니다." : "환자 본인이 동의한 항목입니다. 치료사는 대신 동의할 수 없습니다."}>
      {q.isError ? <Alert tone="danger" title="동의 상태를 불러오지 못했습니다." /> : null}
      <ul className="flex flex-col divide-y divide-line" data-testid="audio-consents">
        {AUDIO_CONSENT_ITEMS.map((i) => {
          const granted = map[i.type] === true;
          return (
            <li key={i.type} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`audio-consent-${i.type}`} data-granted={granted}>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold text-ink">
                  ({i.key}) {i.title} <Badge tone={granted ? "success" : "neutral"}>{granted ? "동의함" : "동의 안 함"}</Badge>
                </p>
                <p className="mt-1 text-[13px] text-ink-2">{i.description}</p>
              </div>
              {editable ? (
                <Button size="sm" variant={granted ? "secondary" : "primary"} disabled={change.isPending} onClick={() => change.mutate({ type: i.type, grant: !granted })}>
                  {granted ? "철회" : "동의"}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** 치료사 상담 진입: 담당 환자 선택 */
export function ConsultationPatientPicker() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: ["consultation-patient-picker", orgId], queryFn: () => rehabApi.therapistPatients({ page: 1, limit: 50 }) });
  return (
    <Panel title="담당 환자 선택" description="상담을 녹음·전사할 담당 환자를 선택하세요. 환자의 상담 음성 동의가 필요합니다.">
      {q.isError ? <Alert tone="danger" title="담당 환자 목록을 불러오지 못했습니다." /> : null}
      {q.data && q.data.items.length === 0 ? <p className="text-sm text-ink-3">담당 환자가 없습니다.</p> : null}
      <ul className="divide-y divide-line" data-testid="consultation-patient-picker">
        {q.data?.items.map((p) => (
          <li key={p.patientId} className="flex items-center justify-between gap-3 py-2 text-[13px]">
            <span>
              {p.displayName} <span className="text-ink-3">({p.patientCode})</span>
            </span>
            <ButtonLink href={`/therapist/patients/${p.patientId}/consultations`} size="sm" variant="secondary">
              상담 기록
            </ButtonLink>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** 환자별 상담 목록 + 새 상담 */
export function PatientConsultations() {
  const patientId = String(useParams<Record<string, string>>().id ?? "");
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const list = useQuery({ queryKey: consultationKeys.list(orgId, patientId), queryFn: () => consultationApi.list(patientId) });
  const create = useMutation({
    mutationFn: () => consultationApi.create(patientId, title.trim() || undefined),
    onSuccess: () => {
      setTitle("");
      void qc.invalidateQueries({ queryKey: consultationKeys.list(orgId, patientId) });
    },
    onError: () => toast.error("상담을 만들지 못했습니다."),
  });
  return (
    <div className="flex flex-col gap-6">
      <Alert tone="info" title="AI 전사는 상담 내용을 텍스트로 바꾸는 초안 도구입니다.">진단·환자 상태 판단·운동 처방·치료 계획 변경을 하지 않으며, 치료사 검토 전 전사는 상담 기록이 아닙니다.</Alert>
      <AudioConsentPanel patientId={patientId} editable={false} />
      <Panel title="상담 목록" action={
        <div className="flex items-center gap-2">
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="상담 제목(선택, 민감 정보 금지)" className="rounded border border-line px-2 py-1 text-[13px]" data-testid="consultation-title" />
          <Button size="sm" onClick={() => create.mutate()} disabled={create.isPending} data-testid="consultation-create">
            새 상담
          </Button>
        </div>
      }>
        {list.isError ? <Alert tone="danger" title="상담 목록을 불러오지 못했습니다." /> : null}
        {list.data && list.data.length === 0 ? <p className="p-5 text-sm text-ink-3">상담이 없습니다.</p> : null}
        <ul className="divide-y divide-line" data-testid="consultation-list">
          {list.data?.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3 text-[13px]">
              <span>
                <Link href={`/therapist/patients/${patientId}/consultations/${c.id}`} className="font-semibold text-primary hover:underline" data-testid="consultation-link">
                  {c.title ?? "상담"}
                </Link>
                <span className="ml-2 text-ink-3">{formatDateTime(c.createdAt)}</span>
              </span>
              <span className="text-ink-2">녹음 {c.recordings.length}건</span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

/** 상담 상세: 녹음·업로드·전사 상태·검토 */
export function ConsultationDetail() {
  const params = useParams<Record<string, string>>();
  const patientId = String(params.id ?? "");
  const consultationId = String(params.consultationId ?? "");
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const { map } = useConsentMap(patientId);
  const consentOk = map.AUDIO_RECORDING === true && map.AUDIO_STORAGE === true;
  const transcribeOk = CONSULTATION_AUDIO_CONSENTS.every((t) => map[t] === true);
  const c = useQuery({
    queryKey: consultationKeys.one(orgId, consultationId),
    queryFn: () => consultationApi.get(consultationId),
    refetchInterval: (q) => (q.state.data?.recordings.some((r) => r.transcriptionStage === "QUEUED" || r.transcriptionStage === "TRANSCRIBING") ? 3000 : false),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: ({ id, all }: { id: string; all: boolean }) => consultationApi.remove(id, all),
    onSuccess: () => void qc.invalidateQueries({ queryKey: consultationKeys.one(orgId, consultationId) }),
    onError: () => toast.error("삭제하지 못했습니다."),
  });
  const retry = useMutation({
    mutationFn: (id: string) => consultationApi.transcribe(id, { retranscribe: true }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: consultationKeys.one(orgId, consultationId) }),
    onError: () => toast.error("전사 요청에 실패했습니다(동의를 확인해주세요)."),
  });
  const recs = c.data?.recordings ?? [];
  const current: ConsultationRecordingView | undefined = recs.find((r) => r.id === selected) ?? recs.find((r) => r.transcriptId);
  return (
    <div className="flex flex-col gap-6">
      <Alert tone="info" title="자동 전사는 정확하지 않을 수 있습니다.">특히 좌우·통증 수치·운동 횟수·시간·약물·부정 표현은 원본 음성으로 확인하세요. 인식되지 않은 내용을 AI가 복원하지 않습니다.</Alert>
      {!transcribeOk ? <Alert tone="warning" title="환자의 상담 음성 동의(A~D)가 모두 있어야 AI 전사를 요청할 수 있습니다." /> : null}
      <RecorderPanel consultationId={consultationId} consentOk={consentOk} onDone={() => void qc.invalidateQueries({ queryKey: consultationKeys.one(orgId, consultationId) })} />
      <Panel title="녹음 목록" description="상태는 서버 처리 단계입니다(가상의 진행률을 표시하지 않음).">
        {c.isError ? <Alert tone="danger" title="상담을 불러오지 못했습니다." /> : null}
        {recs.length === 0 ? <p className="p-5 text-sm text-ink-3">녹음이 없습니다.</p> : null}
        <ul className="divide-y divide-line" data-testid="recording-list">
          {recs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13px]" data-testid="recording-row" data-status={r.status} data-stage={r.transcriptionStage ?? ""}>
              <span className="flex flex-wrap items-center gap-2">
                <span data-testid="recording-status"><Badge tone={r.status === "COMPLETED" ? "success" : r.status === "FAILED" ? "danger" : "info"}>{RECORDING_STATUS_LABEL[r.status]}</Badge></span>
                {r.transcriptionStage ? <span className="text-ink-2" data-testid="recording-stage">{STAGE_LABEL[r.transcriptionStage]}</span> : null}
                {r.transcriptionErrorCode ? <span className="text-ink-3">({r.transcriptionErrorCode})</span> : null}
                <span className="text-ink-3">
                  {fmtMs(r.durationMs)} · {formatDateTime(r.createdAt)}
                </span>
                {!r.audioAvailable && r.fileId ? <Badge tone="neutral">원본 음성 없음</Badge> : null}
              </span>
              <span className="flex gap-2">
                {r.transcriptId ? (
                  <Button size="sm" variant="secondary" onClick={() => setSelected(r.id)} data-testid="open-transcript">
                    전사 보기
                  </Button>
                ) : null}
                {(r.status === "FAILED" || r.status === "CANCELLED") && r.audioAvailable ? (
                  <Button size="sm" variant="secondary" onClick={() => retry.mutate(r.id)} disabled={!transcribeOk}>
                    다시 전사
                  </Button>
                ) : null}
                {r.status !== "DELETED" ? (
                  <Button size="sm" variant="secondary" onClick={() => window.confirm("원본 음성과 전사 텍스트를 삭제할까요? 되돌릴 수 없습니다.") && remove.mutate({ id: r.id, all: true })} data-testid="recording-delete">
                    삭제
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      {current?.transcriptId ? <TranscriptEditor key={current.transcriptId} transcriptId={current.transcriptId} recordingId={current.id} audioAvailable={current.audioAvailable} /> : null}
      <TherapyNotePanel consultationId={consultationId} transcriptId={current?.transcriptId ?? null} consentOk={map.CONSULTATION_TRANSCRIPT_STORAGE === true && map.AI_THERAPY_NOTE_GENERATION === true} />
    </div>
  );
}
