"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Pagination } from "@/components/ui/pagination";
import { Panel } from "@/components/ui/panel";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { copilotAdminApi, copilotKeys } from "@/features/copilot/api";
import { durationText, INTENT_LABEL, NODE_LABEL, RUN_STATUS, toolLabel } from "@/features/copilot/labels";
import { QueryState } from "@/features/rehab/common";
import { useOrg } from "@/features/rehab/use-org";
import { ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/utils/format";

const ms = (v: number | null) => (v === null ? "기록 없음" : durationText(v));

function Stats({ rows }: { rows: [string, string | number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[13px] text-ink-2">{k}</dt>
          <dd className="tabular text-lg font-bold text-navy">{typeof v === "number" ? v.toLocaleString() : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Copilot 운영 화면. 요청·초안·근거·환자·사용자 정보는 서버가 보내지 않는다. */
export function CopilotOps() {
  const { orgId } = useOrg();
  const m = useQuery({ queryKey: copilotKeys.admin(orgId, "metrics"), queryFn: copilotAdminApi.metrics, refetchInterval: 15_000, retry: false });
  const h = useQuery({ queryKey: copilotKeys.admin(orgId, "health"), queryFn: copilotAdminApi.health, refetchInterval: 30_000, retry: false });
  if (m.isError) return <Alert tone="info" title="Copilot 운영 정보를 볼 수 없습니다.">{m.error instanceof ApiError ? m.error.message : "잠시 후 다시 시도해 주세요."}</Alert>;
  const d = m.data;
  if (!d) return <p role="status" className="text-sm text-ink-2">불러오는 중…</p>;
  const count = (...s: string[]) => d.runs.byStatus.filter((x) => s.includes(x.status)).reduce((n, x) => n + x.count, 0);
  return (
    <div className="flex flex-col gap-5" data-testid="copilot-ops">
      <Panel title="상태">
        {h.isError ? <Alert tone="warning" title="AI 서버 상태를 확인하지 못했습니다." /> : null}
        {h.data ? (
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <li className="flex items-center gap-2">기능 <Badge tone={h.data.enabled ? "success" : "neutral"}>{h.data.enabled ? "켜짐" : "꺼짐"}</Badge></li>
            <li className="flex items-center gap-2">AI 서버 <Badge tone={h.data.aiServer === "UP" ? "success" : "danger"}>{h.data.aiServer === "UP" ? "연결됨" : "연결 안 됨"}</Badge></li>
            <li className="flex items-center gap-2">
              진행 상태 저장소 <Badge tone={h.data.checkpointer === "READY" ? "success" : "danger"}>{h.data.checkpointer === "READY" ? "사용 가능" : "사용 불가"}</Badge>
              {h.data.checkpointCount === null ? null : <span className="tabular text-ink-2">{h.data.checkpointCount.toLocaleString()}개</span>}
            </li>
            <li className="flex items-center gap-2">
              언어 모델 <Badge tone={h.data.llmAvailable ? "success" : "danger"}>{h.data.llmAvailable ? "사용 가능" : "사용 불가"}</Badge> <span className="font-mono text-[13px] text-ink-2">{h.data.llmModelId ?? ""}</span>
            </li>
            <li className="text-ink-2">그래프 버전 {h.data.graphVersion ?? "확인 안 됨"}</li>
          </ul>
        ) : null}
      </Panel>
      <Panel title="최근 24시간 실행" description="우리 기관 기준">
        <Stats
          rows={[
            ["전체", d.runs.total24h],
            ["완료", count("COMPLETED")],
            ["일부만 완료", count("PARTIAL")],
            ["실패", count("FAILED")],
            ["반려", count("REJECTED")],
            ["취소·만료", count("CANCELLED", "EXPIRED")],
            ["검토 대기(현재)", d.waitingForReview],
            ["큐 대기(현재)", d.queue.waiting],
            ["처리 중(현재)", d.queue.running],
            ["규칙으로 계획(계획 모델 생략)", d.runs.fastPath24h],
            ["시간 초과", d.timeouts24h],
            ["처리 시간 중앙값", ms(d.duration24h.p50Ms)],
            ["처리 시간 p95", ms(d.duration24h.p95Ms)],
            ["모델 호출", d.llm24h.calls],
            ["모델 호출 중앙값", ms(d.llm24h.p50Ms)],
            ["모델 호출 p95", ms(d.llm24h.p95Ms)],
          ]}
        />
        {d.errors24h.length ? (
          <ul className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3 text-sm">
            {d.errors24h.map((e) => <li key={e.code}><Badge tone="danger">{e.code} {e.count}</Badge></li>)}
          </ul>
        ) : null}
      </Panel>
      <div className="grid gap-5 xl:grid-cols-2">
        <Usage title="요청 종류" head="종류" rows={d.runs.byIntent.map((x) => [INTENT_LABEL[x.intent as keyof typeof INTENT_LABEL] ?? "분류 전", x.count])} />
        <Usage title="단계별 처리 시간" head="단계" timed rows={d.nodes24h.map((x) => [NODE_LABEL[x.name] ?? x.name, x.count, ms(x.p50Ms), ms(x.p95Ms)])} />
      </div>
      <Panel title="조회 도구">
        <TableContainer label="조회 도구별 사용량">
          <Table>
            <THead><TR><TH>도구</TH><TH numeric>실행</TH><TH numeric>실패</TH><TH numeric>중앙값</TH><TH numeric>p95</TH></TR></THead>
            <TBody>
              {d.tools24h.map((t) => <TR key={t.toolName}><TD>{toolLabel(t.toolName)}</TD><TD numeric>{t.count}</TD><TD numeric>{t.failed}</TD><TD numeric>{ms(t.p50Ms)}</TD><TD numeric>{ms(t.p95Ms)}</TD></TR>)}
              {d.tools24h.length === 0 ? <TR><TD colSpan={5}>실행 기록이 없습니다.</TD></TR> : null}
            </TBody>
          </Table>
        </TableContainer>
      </Panel>
      <JobsPanel />
    </div>
  );
}

function Usage({ title, head, rows, timed }: { title: string; head: string; rows: (string | number)[][]; timed?: boolean }) {
  return (
    <Panel title={title}>
      <TableContainer label={title}>
        <Table>
          <THead><TR><TH>{head}</TH><TH numeric>횟수</TH>{timed ? <><TH numeric>중앙값</TH><TH numeric>p95</TH></> : null}</TR></THead>
          <TBody>
            {rows.map(([name, ...v]) => <TR key={name}><TD>{name}</TD>{v.map((x, i) => <TD key={i} numeric>{x}</TD>)}</TR>)}
            {rows.length === 0 ? <TR><TD colSpan={timed ? 4 : 2}>기록이 없습니다.</TD></TR> : null}
          </TBody>
        </Table>
      </TableContainer>
    </Panel>
  );
}

function JobsPanel() {
  const { orgId } = useOrg();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: copilotKeys.admin(orgId, "jobs", page), queryFn: () => copilotAdminApi.jobs(page) });
  return (
    <Panel title="최근 작업">
      <QueryState query={q} isEmpty={(d) => d.items.length === 0} empty={{ title: "작업이 없습니다" }}>
        {(d) => (
          <div className="flex flex-col gap-4">
            <TableContainer label="최근 작업">
              <Table>
                <THead><TR><TH>요청 시각</TH><TH>작업</TH><TH>실행 상태</TH><TH>큐 상태</TH><TH numeric>시도</TH><TH>오류 코드</TH></TR></THead>
                <TBody>
                  {d.items.map((j) => (
                    <TR key={j.id}>
                      <TD className="tabular whitespace-nowrap">{formatDateTime(j.createdAt)}</TD>
                      <TD>{j.jobType === "AGENT_WORKFLOW_RESUME" ? "검토 뒤 이어서" : "새 요청"}</TD>
                      <TD><Badge tone={RUN_STATUS[j.runStatus].tone}>{RUN_STATUS[j.runStatus].label}</Badge></TD>
                      <TD>{j.status}</TD>
                      <TD numeric>{j.attempts}</TD>
                      <TD className="font-mono text-[13px]">{j.errorCode ?? "–"}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableContainer>
            {d.total > d.pageSize ? <Pagination page={page} pageCount={Math.min(20, Math.ceil(d.total / d.pageSize))} totalItems={d.total} onPageChange={setPage} /> : null}
          </div>
        )}
      </QueryState>
    </Panel>
  );
}
