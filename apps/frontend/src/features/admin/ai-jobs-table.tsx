"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import type { AIJobRecord } from "@/types/domain";
import { formatDateTime } from "@/utils/format";

export const JOB_TYPE_LABEL: Record<AIJobRecord["jobType"], string> = {
  POSTURE_ANALYSIS: "자세 분석", MOTION_ANALYSIS: "운동 분석", GAIT_ANALYSIS: "보행 분석", TRANSCRIPTION: "음성 인식", NOTE_GENERATION: "치료 일지 초안", KNOWLEDGE_INDEXING: "문서 색인", KNOWLEDGE_EMBEDDING_REBUILD: "문서 재색인", KNOWLEDGE_ANSWER_GENERATION: "근거 답변 생성", AGENT_WORKFLOW_RUN: "Copilot 요청", AGENT_WORKFLOW_RESUME: "Copilot 검토 반영", REPORT_GENERATION: "리포트 생성", PIPELINE_CHECK: "파이프라인 점검", POSE_ESTIMATION: "서버 자세 추론(테스트)", EXERCISE_CLASSIFICATION: "운동 종류 분류",
};

/** AI 작업 모니터링 — 대상 ID만 표시하고 결과 본문·환자 정보는 표시하지 않는다. */
export function AIJobsTable({ jobs }: { jobs: AIJobRecord[] }) {
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [detail, setDetail] = useState<AIJobRecord | null>(null);
  const rows = jobs.filter((j) => (!status || j.status === status) && (!type || j.jobType === type));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">상태<Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36" options={[{ value: "", label: "전체" }, ...["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"].map((s) => ({ value: s, label: s }))]} /></label>
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">작업 유형<Select value={type} onChange={(e) => setType(e.target.value)} className="w-44" options={[{ value: "", label: "전체" }, ...Object.entries(JOB_TYPE_LABEL).map(([v, l]) => ({ value: v, label: l }))]} /></label>
        <p className="self-end text-sm text-ink-2" aria-live="polite">{rows.length}건</p>
      </div>
      <div role="region" aria-label="AI 작업 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[980px] text-left text-sm">
          <caption className="sr-only">AI 작업 목록 (시연)</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">작업 ID</th><th scope="col" className="px-4 py-2.5">유형</th><th scope="col" className="px-4 py-2.5">상태</th><th scope="col" className="px-4 py-2.5">진행률</th><th scope="col" className="px-4 py-2.5">요청 시간</th><th scope="col" className="px-4 py-2.5 text-right">처리 시간</th><th scope="col" className="px-4 py-2.5">오류 코드</th><th scope="col" className="px-4 py-2.5"><span className="sr-only">상세보기</span></th></tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((j) => (
              <tr key={j.id}>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-[12px]">{j.id.slice(-12)}</td>
                <td className="px-4 py-3">{JOB_TYPE_LABEL[j.jobType]}</td>
                <td className="px-4 py-3"><StatusBadge kind="job" status={j.status} /></td>
                <td className="w-40 px-4 py-3"><ProgressBar value={j.status === "QUEUED" ? 0 : j.progress} label={`작업 ${j.id.slice(-4)} 진행률`} hideLabel size="sm" tone={j.status === "FAILED" ? "danger" : "primary"} /></td>
                <td className="tabular px-4 py-3 text-ink-2">{formatDateTime(j.createdAt)}</td>
                <td className="tabular px-4 py-3 text-right">{j.durationMs != null ? `${(j.durationMs / 1000).toFixed(1)}초` : "—"}</td>
                <td className="px-4 py-3 font-mono text-[12px] text-danger">{j.error?.code ?? <span className="text-ink-3">—</span>}</td>
                <td className="px-4 py-3"><Button size="sm" variant="ghost" onClick={() => setDetail(j)}>상세보기<span className="sr-only"> {j.id.slice(-12)}</span></Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Dialog open={!!detail} onClose={() => setDetail(null)} title="AI 작업 상세" description="결과 본문과 환자 정보는 관리자 화면에 표시하지 않습니다." size="md">
        {detail ? (
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-y-2 text-sm">
            <dt className="text-ink-2">작업 ID</dt><dd className="break-all font-mono text-[12.5px]">{detail.id}</dd>
            <dt className="text-ink-2">유형</dt><dd>{JOB_TYPE_LABEL[detail.jobType]} ({detail.jobType})</dd>
            <dt className="text-ink-2">상태</dt><dd><StatusBadge kind="job" status={detail.status} /></dd>
            <dt className="text-ink-2">대상</dt><dd className="font-mono text-[12.5px]">{detail.target.type} · {detail.target.id.slice(-12)}</dd>
            <dt className="text-ink-2">요청자</dt><dd>{detail.requestedBy}</dd>
            <dt className="text-ink-2">시작·종료</dt><dd className="tabular">{detail.startedAt ? formatDateTime(detail.startedAt) : "—"} → {detail.finishedAt ? formatDateTime(detail.finishedAt) : "—"}</dd>
            <dt className="text-ink-2">오류</dt><dd>{detail.error ? `${detail.error.code} · ${detail.error.retryable ? "재시도 가능 (FAILED → QUEUED)" : "재시도 불가"}` : "없음"}</dd>
            <dt className="text-ink-2">모델 버전</dt><dd>{detail.modelVersion ?? "미연결"}</dd>
          </dl>
        ) : null}
      </Dialog>
    </div>
  );
}
