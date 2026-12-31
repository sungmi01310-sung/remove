"use client";

import type { AnalyticsTimelineEvent, MeasurementSource } from "@remove/shared-types";
import { useInfiniteQuery, type UseQueryResult } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { INTENT_LABEL, RUN_STATUS } from "@/features/copilot/labels";
import { EXERCISE_LABEL } from "@/features/pose-estimation/constants/exercise-labels";
import { ClinicalDisclaimer, QueryError, QueryState } from "@/features/rehab/common";
import { useOrg } from "@/features/rehab/use-org";
import { formatDateTime } from "@/utils/format";
import { analyticsApi, analyticsKey, type PeriodFilter } from "./api";
import { CountBars, CycleChart, QualityDistributionChart } from "./charts";
import { BUCKET_LABEL, EVENT_LABEL, flagLabelOf, percentText, periodText, QUALITY_LABEL, REVIEW_LABEL, SOURCE_LABEL } from "./labels";
import { JointAngleTimeSeries, MeasurementSection } from "./measurements";
import { Computed, countRows, PeriodPicker, Stats, useAnalytics } from "./parts";

const TABS = [
  { id: "overview", label: "개요" }, { id: "posture", label: "자세" }, { id: "motion", label: "관절 움직임" }, { id: "exercise", label: "운동" },
  { id: "gait", label: "보행" }, { id: "consultation", label: "상담" }, { id: "copilot", label: "AI Copilot" }, { id: "quality", label: "데이터 품질" },
];
type TabProps = { id: string; f: PeriodFilter };
type Dated = Parameters<typeof Computed>[0]["data"];

function Loaded<T extends Dated>({ q, children }: { q: UseQueryResult<T>; children: (d: T) => ReactNode }) {
  return <QueryState query={q} loadingLabel="기록을 집계하는 중">{(d) => <Computed data={d} stale={q.isPlaceholderData}>{children(d)}</Computed>}</QueryState>;
}

/** 담당 환자의 기록 통계(8개 탭). 담당이 아니면 서버가 404를 돌려주고 접근 불가 화면을 보여 준다. */
export function PatientAnalytics() {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState("overview");
  const [f, setF] = useState<PeriodFilter>({ period: "LAST_30_DAYS" });
  const [all, setAll] = useState(false);
  const measuring = ["posture", "motion", "gait"].includes(tab);
  return (
    <div className="flex flex-col gap-5" data-testid="patient-analytics">
      <PeriodPicker value={f} onChange={setF}>{measuring ? <div className="pb-2.5"><Checkbox id="an-all" label="검토 전 결과도 표시" checked={all} onChange={(e) => setAll(e.target.checked)} /></div> : null}</PeriodPicker>
      <Tabs items={TABS} value={tab} onValueChange={setTab} ariaLabel="기록 통계 탭">
        {(t) => {
          const p = { id, f };
          if (t === "posture") return <PostureTab key={t} {...p} all={all} />;
          if (t === "motion") return <MotionTab key={t} {...p} all={all} />;
          if (t === "gait") return <GaitTab key={t} {...p} all={all} />;
          if (t === "exercise") return <ExerciseTab {...p} />;
          if (t === "consultation") return <ConsultationTab {...p} />;
          if (t === "copilot") return <CopilotTab {...p} />;
          if (t === "quality") return <QualityTab {...p} />;
          return <OverviewTab {...p} />;
        }}
      </Tabs>
      <ClinicalDisclaimer>기록을 세고 비교한 값입니다. 진단이나 회복 정도, 치료 효과를 뜻하지 않습니다.</ClinicalDisclaimer>
    </div>
  );
}

function OverviewTab({ id, f }: TabProps) {
  const q = useAnalytics(id, "overview", f, () => analyticsApi.overview(id, f));
  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <Panel title="요약">
            <Stats
              rows={[
                ...(["POSTURE", "MOTION", "GAIT"] as MeasurementSource[]).map((s): [string, string, string] => [`${SOURCE_LABEL[s]} 확정`, `${d.counts[s].confirmed}회`, `촬영 ${d.counts[s].sessions}회 · 검토 전 ${d.counts[s].pendingReview}회`]),
                ["운동 이행률", percentText(d.exercise.completionRate), `완료 ${d.exercise.completed} / 대상 일정 ${d.exercise.eligible}`],
                ["운동 수행", `${d.exercise.sessions}회`],
                ["상담", `${d.consultations}회`, `확정한 일지 ${d.confirmedNotes}건`],
                ["승인한 Copilot 정리", `${d.approvedCopilotDrafts}건`, "내가 요청한 것만"],
                ["마지막 기록", d.lastRecordAt ? formatDateTime(d.lastRecordAt) : "기록 없음", "기간과 관계없이"],
              ]}
            />
          </Panel>
          <div className="grid gap-5 xl:grid-cols-2">
            <Panel><CountBars title="측정 기록" description={BUCKET_LABEL[d.coverage.bucket]} source="촬영 세션" period={periodText(d.period)} rows={d.coverage.buckets} series={[{ key: "posture", label: "자세" }, { key: "motion", label: "운동 동작" }, { key: "gait", label: "보행" }]} xLabel="구간 시작일" /></Panel>
            <Panel><CountBars title="운동·상담 기록" description={BUCKET_LABEL[d.coverage.bucket]} source="운동 수행 기록, 상담 기록" period={periodText(d.period)} rows={d.coverage.buckets} series={[{ key: "exercise", label: "운동 수행" }, { key: "consultation", label: "상담" }]} xLabel="구간 시작일" /></Panel>
          </div>
          <TimelineChart id={id} f={f} />
        </>
      )}
    </Loaded>
  );
}

const RESULT_PAGE: Partial<Record<AnalyticsTimelineEvent["type"], string>> = { POSTURE_RESULT: "analysis/pose", MOTION_RESULT: "analysis/exercise", GAIT_RESULT: "analysis/gait" };
function eventHref(patientId: string, e: AnalyticsTimelineEvent): string | null {
  const page = RESULT_PAGE[e.type];
  if (page) return `/therapist/patients/${patientId}/${page}`;
  if (e.type === "CONSULTATION") return `/therapist/consultations/${e.id}`;
  if (e.type === "NOTE_CONFIRMED") return `/therapist/notes/${e.id}`;
  if (e.type === "PLAN_STARTED") return `/therapist/plans/${e.id}`;
  if (e.type === "COPILOT_APPROVED") return `/therapist/copilot/runs/${e.id}`;
  return null;
}
const eventStatus = (e: AnalyticsTimelineEvent) =>
  e.quality ? `${REVIEW_LABEL[e.status as "REVIEWED"] ?? e.status} · 품질 ${QUALITY_LABEL[e.quality].label}` : e.type === "COPILOT_APPROVED" ? (INTENT_LABEL[e.detail as keyof typeof INTENT_LABEL] ?? "") : ({ COMPLETED: "완료", IN_PROGRESS: "진행 중", SCHEDULED: "예정", CANCELLED: "취소", ABORTED: "중단" }[e.status ?? ""] ?? "");

/** 모든 기록을 일어난 순서로. 이어서 불러와도 빠지거나 겹치지 않는다(커서). */
export function TimelineChart({ id, f }: TabProps) {
  const { orgId, membership } = useOrg();
  const q = useInfiniteQuery({
    queryKey: analyticsKey({ org: orgId, member: membership?.id ?? "none" }, id, "timeline", f),
    queryFn: ({ pageParam }) => analyticsApi.timeline(id, f, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    retry: false,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Panel title="기록 타임라인" description="촬영·수행·상담이 일어난 시각 순서입니다.">
      {q.isPending ? <Skeleton className="h-32 w-full" label="타임라인 불러오는 중" /> : null}
      {q.isError ? <QueryError error={q.error} onRetry={() => void q.refetch()} /> : null}
      {q.data && items.length === 0 ? <EmptyState title="이 기간에 기록이 없습니다" /> : null}
      <ol className="divide-y divide-line" data-testid="analytics-timeline">
        {items.map((e) => {
          const href = eventHref(id, e);
          return (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5 text-sm">
              <time dateTime={e.occurredAt} className="tabular w-40 shrink-0 text-ink-2">{formatDateTime(e.occurredAt)}</time>
              {href ? <Link href={href} className="font-semibold text-primary hover:underline">{EVENT_LABEL[e.type]}</Link> : <span className="font-semibold text-navy">{EVENT_LABEL[e.type]}</span>}
              <span className="text-ink-2">{eventStatus(e)}</span>
            </li>
          );
        })}
      </ol>
      {q.hasNextPage ? <Button className="mt-3" size="sm" variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>더 보기</Button> : null}
    </Panel>
  );
}

function PostureTab({ id, f, all }: TabProps & { all: boolean }) {
  const q = useAnalytics(id, "posture", f, () => analyticsApi.measurements(id, "posture", { ...f, includeUnreviewed: all }), { all });
  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <Alert tone="info" title="카메라 기울기는 확인하지 않은 값입니다">각도와 비율은 화면 좌표로 추정했습니다. 카메라가 기울면 값도 달라집니다.</Alert>
          <Panel title="자세 측정" action={<ButtonLink size="sm" variant="secondary" href={`/therapist/patients/${id}/analysis/pose`}>결과 보기</ButtonLink>}><Stats rows={countRows(d.counts)} /></Panel>
          <MeasurementSection data={d} patientId={id} filter={f} />
        </>
      )}
    </Loaded>
  );
}

function MotionTab({ id, f, all }: TabProps & { all: boolean }) {
  const q = useAnalytics(id, "motion", f, () => analyticsApi.measurements(id, "motion", { ...f, includeUnreviewed: all }), { all });
  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <Panel title="운동 동작 분석" action={<ButtonLink size="sm" variant="secondary" href={`/therapist/patients/${id}/analysis/exercise`}>결과 보기</ButtonLink>}><Stats rows={countRows(d.counts)} /></Panel>
          <MeasurementSection data={d} patientId={id} filter={f} />
          {d.latestResultId ? <Panel><JointAngleTimeSeries key={d.latestResultId} resultId={d.latestResultId} /></Panel> : null}
          <Panel title="통계에 넣지 않는 결과" description="아래 결과는 측정값과 섞지 않고 건수만 보여 줍니다.">
            <Stats
              rows={[
                ["실시간 분석 세션", `${d.live.total}회`, `잠정 결과만 있는 세션 ${d.live.provisionalOnly}회`],
                ["운동 인식(실험용)", `${d.experimental?.total ?? 0}회`, `치료사가 확인한 것 ${d.experimental?.therapistConfirmed ?? 0}회`],
                ...(d.experimental?.byType ?? []).map((t): [string, string] => [`실험용 · ${EXERCISE_LABEL[t.exerciseType as keyof typeof EXERCISE_LABEL] ?? t.exerciseType}`, `${t.count}회`]),
              ]}
            />
          </Panel>
        </>
      )}
    </Loaded>
  );
}

function GaitTab({ id, f, all }: TabProps & { all: boolean }) {
  const q = useAnalytics(id, "gait", f, () => analyticsApi.measurements(id, "gait", { ...f, includeUnreviewed: all }), { all });
  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <Alert tone="info" title="걸음 시점은 영상에서 추정한 값입니다">실제 거리와 속도는 재지 않으며, 정상 보행과 비교하지 않습니다.</Alert>
          <Panel title="보행 분석" action={<ButtonLink size="sm" variant="secondary" href={`/therapist/patients/${id}/analysis/gait`}>결과 보기</ButtonLink>}><Stats rows={countRows(d.counts)} /></Panel>
          <MeasurementSection data={d} patientId={id} filter={f} />
          {d.cycle ? <Panel><CycleChart cycle={d.cycle} /></Panel> : null}
        </>
      )}
    </Loaded>
  );
}

export function ExercisePanels({ d }: { d: Awaited<ReturnType<typeof analyticsApi.exercise>> }) {
  return (
    <>
      <Panel title="운동 이행" description="완료한 일정 ÷ 평가 대상 일정. 앞으로의 일정과 취소한 일정은 빼며, 오늘 일정은 끝낸 것만 셉니다.">
        <Stats
          rows={[
            ["이행률", percentText(d.completionRate), d.completionRate === null ? "평가 대상 일정이 없습니다" : `완료 ${d.counts.completed} / 대상 ${d.counts.eligible}`],
            ["일부 완료", d.counts.partial], ["건너뜀", d.counts.skipped], ["기록 없이 지남", d.counts.missed], ["취소", d.counts.cancelled], ["앞으로 남은 일정", d.counts.upcoming + d.counts.pendingToday],
            ["수행 횟수", d.sessions], ["운동한 날", `${d.activeDays}일`],
          ]}
        />
      </Panel>
      <Panel><CountBars title="일정 결과" description={BUCKET_LABEL[d.bucket]} source="운동 일정" period={periodText(d.period)} rows={d.buckets} series={[{ key: "completed", label: "완료" }, { key: "partial", label: "일부 완료" }, { key: "missed", label: "기록 없이 지남" }]} xLabel="구간 시작일" /></Panel>
      <Panel title="운동별 수행">
        <TableContainer label="운동별 수행">
          <Table>
            <THead><TR><TH>운동</TH><TH numeric>기록</TH><TH numeric>완료</TH><TH numeric>일부 완료</TH><TH numeric>건너뜀·중단</TH></TR></THead>
            <TBody>
              {d.byExercise.map((x) => <TR key={x.name}><TD>{x.name}</TD><TD numeric>{x.performances}</TD><TD numeric>{x.completed}</TD><TD numeric>{x.partial}</TD><TD numeric>{x.skipped}</TD></TR>)}
              {d.byExercise.length === 0 ? <TR><TD colSpan={5}>수행 기록이 없습니다.</TD></TR> : null}
            </TBody>
          </Table>
        </TableContainer>
      </Panel>
    </>
  );
}
function ExerciseTab({ id, f }: TabProps) {
  const q = useAnalytics(id, "exercise", f, () => analyticsApi.exercise(id, f));
  return <Loaded q={q}>{(d) => <ExercisePanels d={d} />}</Loaded>;
}

const NOTE = { CONFIRMED: { label: "확정", tone: "success" }, IN_PROGRESS: { label: "작성·검토 중", tone: "warning" }, NONE: { label: "없음", tone: "neutral" } } as const;
function ConsultationTab({ id, f }: TabProps) {
  const q = useAnalytics(id, "consultations", f, () => analyticsApi.consultations(id, f));
  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <Panel title="상담과 치료 일지" description="승인한 일지만 확정으로 셉니다. 초안과 검토 중인 일지는 따로 셉니다.">
            <Stats rows={[["상담", d.consultations.total, `완료 ${d.consultations.completed} · 취소 ${d.consultations.cancelled}`], ["확정한 일지", d.notes.confirmed], ["초안·검토 중", d.notes.draft + d.notes.inReview], ["반려한 일지", d.notes.rejected], ["확정한 전사본", d.transcripts.confirmed, `검토 중 ${d.transcripts.inReview}`]]} />
          </Panel>
          <Panel><CountBars title="상담과 확정 일지" description={BUCKET_LABEL[d.bucket]} source="상담 기록" period={periodText(d.period)} rows={d.buckets} series={[{ key: "consultations", label: "상담" }, { key: "confirmedNotes", label: "확정한 일지" }]} xLabel="구간 시작일" /></Panel>
          <Panel title="최근 상담">
            <TableContainer label="최근 상담">
              <Table>
                <THead><TR><TH>상담 시각</TH><TH>치료 일지</TH><TH>이동</TH></TR></THead>
                <TBody>
                  {d.recent.map((c) => <TR key={c.consultationId}><TD className="tabular">{formatDateTime(c.at)}</TD><TD><Badge tone={NOTE[c.note].tone}>{NOTE[c.note].label}</Badge></TD><TD><Link className="font-semibold text-primary hover:underline" href={`/therapist/consultations/${c.consultationId}`}>상담 열기</Link></TD></TR>)}
                  {d.recent.length === 0 ? <TR><TD colSpan={3}>상담 기록이 없습니다.</TD></TR> : null}
                </TBody>
              </Table>
            </TableContainer>
          </Panel>
        </>
      )}
    </Loaded>
  );
}

function CopilotTab({ id, f }: TabProps) {
  const q = useAnalytics(id, "agent", f, () => analyticsApi.agent(id, f));
  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <Panel title="내가 요청한 Copilot 정리" description="검토 대기는 승인으로 세지 않습니다. 다른 치료사의 요청은 보이지 않습니다.">
            <Stats rows={[["요청", d.total], ["승인", d.approved], ["검토 없이 끝난 조회", d.answered], ["검토 대기", d.waitingReview], ["반려", d.rejected], ["실패·취소·만료", d.failed], ["진행 중", d.running]]} />
          </Panel>
          <Panel title="최근 요청">
            <TableContainer label="최근 Copilot 요청">
              <Table>
                <THead><TR><TH>요청 시각</TH><TH>종류</TH><TH>상태</TH><TH>이동</TH></TR></THead>
                <TBody>
                  {d.recent.map((r) => {
                    const s = RUN_STATUS[r.status as keyof typeof RUN_STATUS];
                    return <TR key={r.runId}><TD className="tabular">{formatDateTime(r.at)}</TD><TD>{INTENT_LABEL[r.intent as keyof typeof INTENT_LABEL] ?? "분류 전"}</TD><TD><Badge tone={r.approved ? "success" : s.tone}>{r.approved ? "승인" : s.label}</Badge></TD><TD><Link className="font-semibold text-primary hover:underline" href={`/therapist/copilot/runs/${r.runId}`}>열기</Link></TD></TR>;
                  })}
                  {d.recent.length === 0 ? <TR><TD colSpan={4}>요청 기록이 없습니다.</TD></TR> : null}
                </TBody>
              </Table>
            </TableContainer>
          </Panel>
        </>
      )}
    </Loaded>
  );
}

function QualityTab({ id, f }: TabProps) {
  const q = useAnalytics(id, "quality", f, () => analyticsApi.quality(id, f));
  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <Panel><QualityDistributionChart sources={d.sources} period={periodText(d.period)} /></Panel>
          {d.sources.map((s) => (
            <Panel key={s.source} title={SOURCE_LABEL[s.source]} description={s.lastMeasuredAt ? `마지막 촬영 ${formatDateTime(s.lastMeasuredAt)} · 촬영 조건 ${s.groups}가지` : "이 기간에 촬영이 없습니다"}>
              {s.counts.sessions === 0 ? null : (
                <div className="grid gap-5 text-sm md:grid-cols-3">
                  <List title="자주 나온 품질 표시" rows={s.flags.map((x) => [flagLabelOf(s.source, x.code), `${x.sessions}회`])} />
                  <List title="값을 만들지 못한 지표(확정 결과)" rows={s.missingMetrics.map((x) => [x.label, `${x.sessions}회`])} />
                  <List title="분석 버전" rows={s.algorithmVersions.map((x) => [x.version, `${x.sessions}회`])} />
                </div>
              )}
            </Panel>
          ))}
        </>
      )}
    </Loaded>
  );
}
function List({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <section>
      <h3 className="font-semibold text-navy">{title}</h3>
      {rows.length ? <ul className="mt-2 flex flex-col gap-1">{rows.map(([k, v]) => <li key={k} className="flex justify-between gap-3"><span>{k}</span><span className="tabular text-ink-2">{v}</span></li>)}</ul> : <p className="mt-2 text-ink-2">없음</p>}
    </section>
  );
}
