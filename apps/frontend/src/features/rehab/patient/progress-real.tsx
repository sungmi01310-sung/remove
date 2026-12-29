"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { BarChart } from "@/components/charts/bar-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { CONTEXT, SERIES } from "@/components/charts/palette";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/stores/toast-store";
import { formatDate, formatDateTime, formatMonthDay } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { ClinicalDisclaimer, MutationError, QueryState } from "../common";
import { SESSION_STATUS, StatusPill } from "../labels";
import { newRequestId, useOrg } from "../use-org";

const shift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** 재활 활동 기록(실제 API). 운동 이행률은 서버 집계값이며 의학적 회복률이 아니다. 데이터 부족은 0%가 아니라 '데이터 부족'으로 표시. */
export function ProgressReal() {
  const { orgId } = useOrg();
  const params = useSearchParams();
  const [range, setRange] = useState("30");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const today = useQuery({ queryKey: rk.today(orgId), queryFn: () => rehabApi.today() });
  const base = today.data?.date;
  const from = range === "custom" ? custom.from || undefined : base ? shift(base, -(Number(range) - 1)) : undefined;
  const to = range === "custom" ? custom.to || undefined : base;
  const q = useQuery({ queryKey: rk.progress(orgId, "me", `${from}:${to}`), queryFn: () => rehabApi.myProgress(from, to), enabled: Boolean(base) && (range !== "custom" || Boolean(custom.from && custom.to)) });

  return (
    <div className="flex flex-col gap-6">
      <CheckInPanel highlight={params.get("checkin") === "1"} sessionId={params.get("session")} />
      <Tabs items={[{ id: "7", label: "최근 7일" }, { id: "30", label: "최근 30일" }, { id: "custom", label: "기간 선택" }]} value={range} onValueChange={setRange} ariaLabel="기간" variant="segmented" />
      {range === "custom" ? (
        <div className="flex flex-wrap gap-3">
          <Field id="pr-from" label="시작일"><Input id="pr-from" type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></Field>
          <Field id="pr-to" label="종료일"><Input id="pr-to" type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></Field>
        </div>
      ) : null}
      <QueryState query={q} loadingLabel="활동 기록 불러오는 중">
        {(d) => {
          const a = d.adherence;
          return (
            <>
              <section className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="운동 이행 요약" data-testid="adherence">
                <div className="col-span-2 rounded-xl border border-line bg-surface p-4 lg:col-span-1">
                  <p className="text-[13px] text-ink-3">운동 이행률</p>
                  <p className="mt-1 text-3xl font-bold text-navy tabular-nums" data-testid="completion-rate">{a.completionRate === null ? "데이터 부족" : `${a.completionRate}%`}</p>
                  <p className="text-[12px] text-ink-3">완료 {a.completedCount} / 대상 {a.eligibleCount}</p>
                </div>
                {([["부분 완료", a.partialCount], ["건너뜀", a.skippedCount], ["미수행", a.missedCount], ["남은 예정", a.upcomingCount + a.pendingTodayCount]] as const).map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-line bg-surface p-4"><p className="text-[13px] text-ink-3">{k}</p><p className="mt-1 text-2xl font-bold text-navy tabular-nums">{v}</p></div>
                ))}
              </section>
              <ClinicalDisclaimer />
              <ChartFrame
                title="기간별 운동 완료 현황"
                description="날짜별 일정 결과(건)"
                source="RE:MOVE 운동 일정 기록(서버 집계)"
                period={`${formatDate(a.from)} ~ ${formatDate(a.to)} (${a.timezone})`}
                legend={[{ label: "완료", color: SERIES[0] }, { label: "부분 완료", color: SERIES[2] }, { label: "미수행", color: CONTEXT }]}
                empty={d.daily.every((p) => p.scheduled === 0)}
                emptyText="이 기간에 예정된 운동이 없습니다"
                table={{ caption: "날짜별 운동 기록", columns: ["날짜", "예정", "완료", "부분 완료", "건너뜀", "미수행"], rows: d.daily.map((p) => [formatMonthDay(p.date), p.scheduled, p.completed, p.partial, p.skipped, p.missed]) }}
              >
                <BarChart data={d.daily.map((p) => ({ date: formatMonthDay(p.date), completed: p.completed, partial: p.partial, missed: p.missed }))} categoryKey="date" series={[{ key: "completed", label: "완료", color: SERIES[0] }, { key: "partial", label: "부분 완료", color: SERIES[2] }, { key: "missed", label: "미수행", color: CONTEXT }]} xLabel="날짜" yLabel="일정" yUnit="건" />
              </ChartFrame>
              <Panel title="운동 활동 캘린더">
                <ul className="grid grid-cols-7 gap-1" aria-label="날짜별 운동 상태">
                  {d.daily.slice(-28).map((p) => {
                    const mark = p.scheduled === 0 ? "" : p.completed ? "✓" : p.partial ? "◑" : p.skipped ? "–" : p.missed ? "×" : "○";
                    const label = p.scheduled === 0 ? "일정 없음" : p.completed ? "완료" : p.partial ? "부분 완료" : p.skipped ? "건너뜀" : p.missed ? "미수행" : "예정";
                    return (
                      <li key={p.date} className={`flex aspect-square flex-col items-center justify-center rounded-md border text-[12px] ${p.completed ? "border-primary bg-primary-50 text-primary" : p.scheduled ? "border-line bg-surface text-ink-2" : "border-transparent bg-canvas text-ink-3"}`} aria-label={`${formatMonthDay(p.date)} ${label}`}>
                        <span>{p.date.slice(8)}</span>
                        <span aria-hidden className="font-bold">{mark}</span>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="최근 운동 기록">
                  {d.recentSessions.length ? (
                    <ul className="flex flex-col gap-2 text-[14px]">{d.recentSessions.map((s) => <li key={s.id} className="flex items-center justify-between"><span>{formatMonthDay(s.scheduledDate)}</span><StatusPill entry={SESSION_STATUS[s.status]} /></li>)}</ul>
                  ) : <p className="text-[13px] text-ink-3">기록이 없습니다.</p>}
                </Panel>
                <Panel title="치료사 피드백">
                  {d.recentFeedback.length ? (
                    <ul className="flex flex-col gap-3" data-testid="patient-feedback">{d.recentFeedback.map((f) => <li key={f.id} className="rounded-lg border border-line p-3 text-[14px]"><p className="text-[12.5px] text-ink-3">{f.therapist.displayName} · {f.publishedAt ? formatDateTime(f.publishedAt) : ""}</p><p className="mt-1 whitespace-pre-wrap">{f.content}</p></li>)}</ul>
                  ) : <p className="text-[13px] text-ink-3">공개된 피드백이 없습니다.</p>}
                </Panel>
              </div>
            </>
          );
        }}
      </QueryState>
      <MyCheckIns />
    </div>
  );
}

function CheckInPanel({ highlight, sessionId }: { highlight: boolean; sessionId: string | null }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [f, setF] = useState({ discomfort: "", difficulty: "", note: "", review: false });
  const [key, setKey] = useState(() => newRequestId());
  const save = useMutation({
    mutationFn: () => rehabApi.createCheckIn({ exerciseSessionId: sessionId, discomfortScore: f.discomfort === "" ? null : Number(f.discomfort), perceivedDifficulty: f.difficulty === "" ? null : Number(f.difficulty), conditionNote: f.note.trim() || null, requestsTherapistReview: f.review, clientRequestId: key }),
    onSuccess: () => { setF({ discomfort: "", difficulty: "", note: "", review: false }); setKey(newRequestId()); void qc.invalidateQueries({ queryKey: rk.checkIns(orgId, "me") }); toast.success("상태를 기록했습니다", f.review ? "담당 치료사에게 확인을 요청했습니다." : undefined); },
  });
  return (
    <Panel title={highlight ? "오늘 운동 후 상태를 남겨 주세요" : "내 상태 기록"} description="본인이 직접 입력하는 자기보고입니다. 진단이나 회복 정도를 판정하는 값이 아닙니다." className={highlight ? "border-primary" : undefined}>
      <form className="grid gap-3 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }} data-testid="check-in-form">
        <Field id="ci-discomfort" label="불편감(0~10)"><Input id="ci-discomfort" type="number" inputMode="numeric" min={0} max={10} value={f.discomfort} onChange={(e) => setF({ ...f, discomfort: e.target.value })} /></Field>
        <Field id="ci-difficulty" label="체감 난이도(1~5)"><Input id="ci-difficulty" type="number" inputMode="numeric" min={1} max={5} value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })} /></Field>
        <div className="flex items-end"><Checkbox id="ci-review" label="담당 치료사 확인 요청" checked={f.review} onChange={(e) => setF({ ...f, review: e.target.checked })} /></div>
        <Field id="ci-note" label="메모" className="md:col-span-3"><Textarea id="ci-note" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={1000} /></Field>
        <div className="md:col-span-3"><MutationError error={save.error} /></div>
        <Button type="submit" loading={save.isPending} disabled={save.isPending || (f.discomfort === "" && f.difficulty === "" && !f.note.trim())} className="md:col-span-3 md:justify-self-start" data-testid="save-check-in">상태 기록 저장</Button>
      </form>
    </Panel>
  );
}

function MyCheckIns() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.checkIns(orgId, "me"), queryFn: () => rehabApi.myCheckIns() });
  return (
    <Panel title="내가 입력한 상태 기록" description="자기보고">
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty={{ title: "상태 기록이 없습니다" }}>
        {(rows) => (
          <ul className="flex flex-col gap-2 text-[14px]">
            {rows.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                <span className="text-ink-3">{formatDateTime(c.recordedAt)}</span>
                <span>불편감 {c.discomfortScore ?? "-"}/10 · 난이도 {c.perceivedDifficulty ?? "-"}/5</span>
                {c.requestsTherapistReview ? <Badge tone={c.acknowledgedAt ? "success" : "warning"}>{c.acknowledgedAt ? "치료사 확인함" : "확인 요청"}</Badge> : null}
                {c.conditionNote ? <p className="w-full whitespace-pre-wrap text-ink-2">{c.conditionNote}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}
