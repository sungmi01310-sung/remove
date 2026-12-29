"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AnalysisJobView, SimulationMode } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { MutationError, QueryState } from "@/features/rehab/common";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/utils/format";
import { aiPipelineApi, isTerminal, pollInterval, uploadDiagnosticFile } from "./api";

const PRESETS: Record<string, { label: string; points: number[][] }> = {
  right: { label: "직각(90°) — [1,0] [0,0] [0,1]", points: [[1, 0], [0, 0], [0, 1]] },
  straight: { label: "직선(180°) — [-1,0] [0,0] [1,0]", points: [[-1, 0], [0, 0], [1, 0]] },
  zigzag: { label: "지그재그 5점", points: [[0, 0], [1, 1], [2, 0], [3, 1], [4, 0]] },
};

const SIMULATIONS: Array<{ value: SimulationMode; label: string }> = [
  { value: "NONE", label: "정상 처리" },
  { value: "DELAY", label: "지연(취소·타임아웃 확인)" },
  { value: "TRANSIENT_ERROR", label: "일시 장애(재시도 확인)" },
  { value: "PERMANENT_ERROR", label: "영구 오류(즉시 실패)" },
];

const FLOW = ["PENDING", "QUEUED", "RUNNING", "SUCCEEDED"] as const;
const keys = {
  caps: (org: string) => ["ai-pipeline", org, "capabilities"] as const,
  jobs: (org: string) => ["ai-pipeline", org, "jobs"] as const,
  job: (org: string, id: string) => ["ai-pipeline", org, "job", id] as const,
  result: (org: string, id: string) => ["ai-pipeline", org, "result", id] as const,
};

/**
 * STEP 07 비동기 파이프라인 연결 점검 화면 (실제 인증 모드 · ADMIN/THERAPIST).
 * PIPELINE_CHECK는 합성 좌표의 결정적 기하 연산이며 AI 모델 추론·임상 결과가 아니다.
 * 작업 상태는 폴링(1초→2초→5초)으로 갱신하고 종료 상태에서 멈춘다.
 */
export function AiPipelinePanel() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [preset, setPreset] = useState("right");
  const [simulation, setSimulation] = useState<SimulationMode>("NONE");
  const [delayMs, setDelayMs] = useState(3000);
  const [file, setFile] = useState<File | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  // 같은 제출을 재시도하는 동안 유지되는 멱등성 키(성공 후 새로 발급)
  const [idemKey, setIdemKey] = useState(() => newRequestId());

  const caps = useQuery({ queryKey: keys.caps(orgId), queryFn: aiPipelineApi.capabilities, staleTime: 30_000 });
  const jobs = useQuery({ queryKey: keys.jobs(orgId), queryFn: aiPipelineApi.myJobs });

  const submit = useMutation({
    mutationFn: async () => {
      let inputFileId: string | undefined;
      if (file) inputFileId = (await uploadDiagnosticFile(file)).id;
      return aiPipelineApi.pipelineCheck(
        {
          points: inputFileId ? undefined : PRESETS[preset]!.points,
          inputFileId,
          simulation: simulation === "NONE" ? undefined : { mode: simulation, delayMs: simulation === "DELAY" ? delayMs : 0 },
        },
        idemKey,
      );
    },
    onSuccess: (r) => {
      setJobId(r.job.id);
      setIdemKey(newRequestId());
      qc.setQueryData(keys.job(orgId, r.job.id), r.job);
      void qc.invalidateQueries({ queryKey: keys.jobs(orgId) });
    },
  });

  return (
    <div className="flex flex-col gap-5">
      <Alert tone="info" title="개발·테스트 전용 연결 점검">
        NestJS → Redis(BullMQ) → Worker → FastAPI → PostgreSQL 흐름을 확인합니다. 결과는 합성 좌표의 수치 연산이며 AI 모델 추론이나 임상 결과가 아닙니다. 환자 데이터는 사용하지 않습니다.
      </Alert>

      <Panel title="AI 엔진 상태" description="FastAPI 내부 capabilities (30초 캐시)">
        <QueryState query={caps}>
          {(c) => (
            <div className="flex flex-col gap-3">
              <p className="text-sm">
                AI 서버: <Badge tone={c.aiServer === "AVAILABLE" ? "success" : "danger"}>{c.aiServer === "AVAILABLE" ? "연결됨" : "연결 안 됨"}</Badge>
              </p>
              {c.capabilities.length ? (
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {c.capabilities.map((e) => (
                    <li key={e.type} className={cn("rounded-md border px-3 py-2 text-[13px]", e.available ? "border-line" : "border-dashed border-line-strong bg-canvas")}>
                      <p className="font-mono font-semibold">{e.type}</p>
                      <p className={cn("mt-0.5", e.available ? "text-success" : "text-ink-2")}>
                        {e.available ? `사용 가능 · ${e.engineName}@${e.engineVersion}` : e.unavailableReason === "NOT_IMPLEMENTED" ? "아직 분석 엔진이 연결되지 않았습니다." : `사용 불가 · ${e.unavailableReason ?? ""}`}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-2">AI 서버에 연결할 수 없어 기능 목록을 확인하지 못했습니다.</p>
              )}
            </div>
          )}
        </QueryState>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Panel title="점검 작업 요청">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit.mutate();
            }}
          >
            <Field id="preset" label="합성 좌표" hint="파일을 선택하면 좌표 대신 파일 검증을 실행합니다.">
              <Select id="preset" value={preset} onChange={(e) => setPreset(e.target.value)} options={Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.label }))} disabled={!!file} />
            </Field>
            <Field id="simulation" label="장애 시뮬레이션">
              <Select id="simulation" value={simulation} onChange={(e) => setSimulation(e.target.value as SimulationMode)} options={SIMULATIONS} />
            </Field>
            {simulation === "DELAY" ? (
              <Field id="delay" label="지연(ms)" hint="Worker HTTP 타임아웃보다 길면 타임아웃 재시도를 확인할 수 있습니다.">
                <Input id="delay" type="number" min={0} max={120000} step={500} value={delayMs} onChange={(e) => setDelayMs(Number(e.target.value))} />
              </Field>
            ) : null}
            <Field id="file" label="입력 파일(선택)" hint="합성 텍스트·JSON·PNG, 1MB 이하. 실제 환자 파일을 올리지 마세요.">
              <input
                id="file"
                type="file"
                accept="text/plain,application/json,image/png"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-canvas file:px-3 file:py-1.5 file:text-sm file:font-semibold"
              />
            </Field>
            <MutationError error={submit.error} />
            <Button type="submit" loading={submit.isPending}>
              작업 요청
            </Button>
          </form>
        </Panel>

        <Panel title="작업 상태" description={jobId ? <span className="font-mono text-[12px]">{jobId}</span> : "작업을 요청하거나 최근 작업을 선택하세요."}>
          {jobId ? <JobTracker key={jobId} jobId={jobId} orgId={orgId} /> : <p className="text-sm text-ink-2">선택된 작업이 없습니다.</p>}
        </Panel>
      </div>

      <Panel title="내가 요청한 최근 작업">
        <QueryState query={jobs} isEmpty={(d) => d.length === 0} empty={{ title: "요청한 작업이 없습니다" }}>
          {(list) => (
            <ul className="divide-y divide-line">
              {list.map((j) => (
                <li key={j.id}>
                  <button type="button" onClick={() => setJobId(j.id)} className={cn("flex w-full flex-wrap items-center gap-3 py-2.5 text-left text-sm hover:bg-canvas", j.id === jobId && "bg-primary-50")}>
                    <span className="font-mono text-[12px] text-ink-2">{j.id.slice(-12)}</span>
                    <StatusBadge kind="job" status={j.status} />
                    <span className="tabular text-ink-2">
                      시도 {j.attempts}/{j.maxAttempts}
                    </span>
                    <span className="ml-auto tabular text-[13px] text-ink-2">{formatDateTime(j.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </Panel>
    </div>
  );
}

function JobTracker({ jobId, orgId }: { jobId: string; orgId: string }) {
  const qc = useQueryClient();
  const job = useQuery({
    queryKey: keys.job(orgId, jobId),
    queryFn: () => aiPipelineApi.job(jobId),
    refetchInterval: (q) => pollInterval(q.state.data, q.state.status === "error"),
  });
  const done = job.data?.status === "SUCCEEDED" && job.data.resultAvailable;
  const result = useQuery({ queryKey: keys.result(orgId, jobId), queryFn: () => aiPipelineApi.result(jobId), enabled: done, staleTime: Infinity });
  const cancel = useMutation({
    mutationFn: () => aiPipelineApi.cancel(jobId),
    onSuccess: (j) => {
      qc.setQueryData(keys.job(orgId, jobId), j);
      void qc.invalidateQueries({ queryKey: keys.jobs(orgId) });
    },
  });

  return (
    <QueryState query={job}>
      {(j) => (
        <div className="flex flex-col gap-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge kind="job" status={j.status} />
            <span className="tabular text-sm text-ink-2">
              시도 {j.attempts}/{j.maxAttempts}
            </span>
            {!isTerminal(j.status) && j.status !== "CANCEL_REQUESTED" ? (
              <Button size="sm" variant="secondary" className="ml-auto" loading={cancel.isPending} onClick={() => cancel.mutate()}>
                작업 취소
              </Button>
            ) : null}
          </div>
          <Stepper job={j} />
          {j.status === "RETRYING" && j.error === null ? <p className="text-[13px] text-warning">일시 오류로 재시도를 기다리는 중입니다.</p> : null}
          {j.error ? (
            <Alert tone="danger" title="작업 실패">
              오류 코드 <span className="font-mono">{j.error.code}</span>
            </Alert>
          ) : null}
          <MutationError error={cancel.error} />
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
            <dt className="text-ink-2">요청</dt>
            <dd className="tabular">{formatDateTime(j.createdAt)}</dd>
            <dt className="text-ink-2">처리 시작</dt>
            <dd className="tabular">{j.startedAt ? formatDateTime(j.startedAt) : "—"}</dd>
            <dt className="text-ink-2">종료</dt>
            <dd className="tabular">{j.finishedAt ? formatDateTime(j.finishedAt) : "—"}</dd>
          </dl>
          {done ? (
            <QueryState query={result}>
              {(r) => (
                <div className="rounded-md border border-line">
                  <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-[13px]">
                    <Badge tone="neutral">{r.resultSource === "SYNTHETIC_TEST" ? "합성 테스트 결과" : r.resultSource}</Badge>
                    <span className="font-mono">
                      {r.engineName}@{r.engineVersion}
                    </span>
                    <span className="text-ink-2">· 모델 {r.modelName ?? "없음(수치 연산)"} · {r.device ?? "—"}</span>
                    <span className="ml-auto tabular text-ink-2">
                      AI 서버 {r.inferenceDurationMs}ms · 전체 {r.totalProcessingDurationMs}ms
                    </span>
                  </div>
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">점검 결과 지표</caption>
                    <thead className="text-[12px] text-ink-2">
                      <tr>
                        <th scope="col" className="px-3 py-1.5">지표</th>
                        <th scope="col" className="px-3 py-1.5 text-right">값</th>
                        <th scope="col" className="px-3 py-1.5">단위</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {r.metrics.map((m) => (
                        <tr key={m.code}>
                          <td className="px-3 py-1.5 font-mono text-[12.5px]">{m.code}</td>
                          <td className="tabular px-3 py-1.5 text-right">{m.value}</td>
                          <td className="px-3 py-1.5 text-ink-2">{m.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="border-t border-line px-3 py-2 text-[12px] text-ink-2">{r.qualityFlags.join(" · ")}</p>
                </div>
              )}
            </QueryState>
          ) : null}
        </div>
      )}
    </QueryState>
  );
}

function Stepper({ job }: { job: AnalysisJobView }) {
  const reached = (s: (typeof FLOW)[number]) => {
    const order = { PENDING: 0, QUEUED: 1, RUNNING: 2, RETRYING: 2, CANCEL_REQUESTED: 2, SUCCEEDED: 3, FAILED: 2, CANCELLED: 2 } as const;
    return order[job.status] >= FLOW.indexOf(s);
  };
  const failedLike = job.status === "FAILED" || job.status === "CANCELLED";
  return (
    <ol className="flex items-center gap-1 text-[12px]" aria-label="작업 진행 단계">
      {FLOW.map((s, i) => (
        <li key={s} className="flex flex-1 items-center gap-1">
          <span className={cn("rounded px-1.5 py-0.5 font-mono", reached(s) ? "bg-primary text-white" : "bg-canvas text-ink-2", failedLike && s === "SUCCEEDED" && "line-through")}>{s}</span>
          {i < FLOW.length - 1 ? <span aria-hidden className={cn("h-px flex-1", reached(FLOW[i + 1]!) ? "bg-primary" : "bg-line")} /> : null}
        </li>
      ))}
    </ol>
  );
}
