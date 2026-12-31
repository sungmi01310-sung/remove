"use client";

import type { MeasurementSource } from "@remove/shared-types";
import { MEASUREMENT_SOURCES } from "@remove/shared-types";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { ClinicalDisclaimer, QueryState } from "@/features/rehab/common";
import { formatDateTime } from "@/utils/format";
import { analyticsApi, type PeriodFilter } from "./api";
import { CountBars } from "./charts";
import { BUCKET_LABEL, jobLabel, msText, percentText, periodText, SOURCE_LABEL } from "./labels";
import { MeasurementSection } from "./measurements";
import { Computed, PeriodPicker, Stats, useAnalytics } from "./parts";
import { ExercisePanels } from "./patient-analytics";

/** 치료사: 활성 담당 환자 전체의 기록 현황 */
export function TherapistAnalytics() {
  const [f, setF] = useState<PeriodFilter>({ period: "LAST_30_DAYS" });
  const q = useAnalytics("therapist", "overview", f, () => analyticsApi.therapist(f));
  return (
    <div className="flex flex-col gap-5" data-testid="therapist-analytics">
      <PeriodPicker value={f} onChange={setF} />
      <QueryState query={q} loadingLabel="기록을 집계하는 중">
        {(d) => (
          <Computed data={d} stale={q.isPlaceholderData}>
            <Panel title="요약" description="현재 담당하는 환자만 셉니다.">
              <Stats
                rows={[
                  ["담당 환자", `${d.assignedPatients}명`, `이 기간에 기록이 있는 환자 ${d.patientsWithRecords}명`], ["진행 중 프로그램", d.activePlans, "현재 기준"], ["운동 수행", `${d.exerciseSessions}회`],
                  ["상담", `${d.consultations}회`, `확정한 일지 ${d.confirmedNotes}건`], ["Copilot 검토 대기", d.copilotWaitingReview, "현재 기준"],
                ]}
              />
            </Panel>
            <Panel title="측정 현황" description="촬영 세션 기준입니다. 다시 분석해도 한 번만 셉니다.">
              <TableContainer label="측정 현황">
                <Table>
                  <THead><TR><TH>분석</TH><TH numeric>촬영</TH><TH numeric>확정</TH><TH numeric>검토 전</TH><TH numeric>검토 제외</TH><TH numeric>품질 제한적</TH><TH numeric>품질 부족</TH></TR></THead>
                  <TBody>
                    {MEASUREMENT_SOURCES.map((s) => { const c = d.measurements[s]; return <TR key={s}><TD>{SOURCE_LABEL[s]}</TD><TD numeric>{c.sessions}</TD><TD numeric>{c.confirmed}</TD><TD numeric>{c.pendingReview}</TD><TD numeric>{c.rejected}</TD><TD numeric>{c.limitedQuality}</TD><TD numeric>{c.insufficientQuality}</TD></TR>; })}
                  </TBody>
                </Table>
              </TableContainer>
            </Panel>
            <Panel title="최근 기록이 있는 환자">
              {d.recentPatients.length === 0 ? <EmptyState title="이 기간에 기록이 있는 담당 환자가 없습니다" /> : (
                <TableContainer label="최근 기록이 있는 환자">
                  <Table>
                    <THead><TR><TH>환자</TH><TH>마지막 기록</TH><TH numeric>검토 전 결과</TH><TH>이동</TH></TR></THead>
                    <TBody>{d.recentPatients.map((p) => <TR key={p.patientId}><TD>{p.displayName} <span className="font-mono text-[12.5px] text-ink-3">{p.patientCode}</span></TD><TD className="tabular">{formatDateTime(p.lastRecordAt)}</TD><TD numeric>{p.pendingReview}</TD><TD><Link className="font-semibold text-primary hover:underline" href={`/therapist/patients/${p.patientId}/analytics`}>기록 통계</Link></TD></TR>)}</TBody>
                  </Table>
                </TableContainer>
              )}
            </Panel>
          </Computed>
        )}
      </QueryState>
      <ClinicalDisclaimer>기록 건수와 상태입니다. 환자의 상태나 치료 효과를 평가하지 않습니다.</ClinicalDisclaimer>
    </div>
  );
}

const MY_TABS = [{ id: "EXERCISE", label: "운동" }, ...MEASUREMENT_SOURCES.map((s) => ({ id: s as string, label: SOURCE_LABEL[s] }))];

/** 환자: 치료사가 공개한 결과와 본인 운동 기록만 */
export function MyAnalytics() {
  const [f, setF] = useState<PeriodFilter>({ period: "LAST_30_DAYS" });
  const [tab, setTab] = useState("EXERCISE");
  const q = useAnalytics("me", "overview", f, () => analyticsApi.mine(f));
  return (
    <div className="flex flex-col gap-5" data-testid="my-analytics">
      <PeriodPicker value={f} onChange={setF} />
      <QueryState query={q} loadingLabel="기록을 집계하는 중">
        {(d) => (
          <Computed data={d} stale={q.isPlaceholderData}>
            <Panel title="요약" description="측정 결과는 치료사가 확인하고 공개한 것만 보입니다.">
              <Stats rows={[["운동 이행률", percentText(d.exercise.completionRate), `완료 ${d.exercise.completed} / 대상 일정 ${d.exercise.eligible}`], ["운동 수행", `${d.exercise.sessions}회`], ...MEASUREMENT_SOURCES.map((s): [string, string] => [`공개된 ${SOURCE_LABEL[s]} 결과`, `${d.published[s]}회`])]} />
            </Panel>
          </Computed>
        )}
      </QueryState>
      <Tabs items={MY_TABS} value={tab} onValueChange={setTab} ariaLabel="내 기록 종류">{(t) => (t === "EXERCISE" ? <MyExercise f={f} /> : <MyMeasurements key={t} source={t as MeasurementSource} f={f} />)}</Tabs>
      <ClinicalDisclaimer>숫자의 변화만 보여 줍니다. 회복 정도나 진단이 아니니, 궁금한 점은 담당 치료사에게 물어보세요.</ClinicalDisclaimer>
    </div>
  );
}
function MyExercise({ f }: { f: PeriodFilter }) {
  const q = useAnalytics("me", "exercise", f, () => analyticsApi.myExercise(f));
  return <QueryState query={q}>{(d) => <Computed data={d} stale={q.isPlaceholderData}><ExercisePanels d={d} /></Computed>}</QueryState>;
}
function MyMeasurements({ source, f }: { source: MeasurementSource; f: PeriodFilter }) {
  const q = useAnalytics("me", source, f, () => analyticsApi.myMeasurements(source, f));
  return (
    <QueryState query={q} isEmpty={(d) => d.series.length === 0} empty={{ title: "이 기간에 공개된 결과가 없습니다", description: "치료사가 결과를 확인하고 공개하면 여기에 나타납니다." }}>
      {(d) => <Computed data={d} stale={q.isPlaceholderData}><MeasurementSection data={d} filter={f} /></Computed>}
    </QueryState>
  );
}

/** 관리자: 작업 건수와 시간만. 환자·치료사·측정값은 서버가 보내지 않는다. */
export function AdminAnalytics() {
  const [f, setF] = useState<PeriodFilter>({ period: "LAST_7_DAYS" });
  const ops = useAnalytics("admin", "operations", f, () => analyticsApi.operations(f));
  const jobs = useAnalytics("admin", "ai-jobs", f, () => analyticsApi.aiJobs(f));
  const models = useAnalytics("admin", "models", f, () => analyticsApi.models(f));
  return (
    <div className="flex flex-col gap-5" data-testid="admin-analytics">
      <PeriodPicker value={f} onChange={setF} />
      <QueryState query={ops} loadingLabel="작업을 집계하는 중">
        {(d) => (
          <Computed data={d} stale={ops.isPlaceholderData}>
            <Panel title="AI 작업" description="실패율 = 실패 ÷ (성공 + 실패). 취소한 작업과 진행 중인 작업은 뺍니다.">
              <Stats
                rows={[
                  ["전체 작업", d.jobs.total], ["성공", d.jobs.succeeded], ["실패", d.jobs.failed], ["취소", d.jobs.cancelled], ["진행 중", d.jobs.open], ["실패율", percentText(d.failureRate)],
                  ["처리 시간 중앙값", msText(d.processing.p50Ms), `실행 ${d.processing.samples}건`], ["처리 시간 p95", msText(d.processing.p95Ms)], ["대기 시간 중앙값", msText(d.queueWait.p50Ms), `실행 ${d.queueWait.samples}건`], ["대기 시간 p95", msText(d.queueWait.p95Ms)],
                ]}
              />
            </Panel>
            <Panel><CountBars title="작업 결과" description={BUCKET_LABEL[d.bucket]} source="AI 작업 기록" period={periodText(d.period)} rows={d.buckets} series={[{ key: "succeeded", label: "성공" }, { key: "failed", label: "실패" }]} xLabel="구간 시작일" /></Panel>
          </Computed>
        )}
      </QueryState>
      <Panel title="작업 종류별">
        <QueryState query={jobs} isEmpty={(d) => d.types.length === 0} empty={{ title: "이 기간에 작업이 없습니다" }}>
          {(d) => (
            <div className="flex flex-col gap-4">
              <TableContainer label="작업 종류별 통계">
                <Table>
                  <THead><TR><TH>종류</TH><TH numeric>전체</TH><TH numeric>성공</TH><TH numeric>실패</TH><TH numeric>실패율</TH><TH numeric>처리 중앙값</TH><TH numeric>처리 p95</TH><TH numeric>시간 표본</TH></TR></THead>
                  <TBody>{d.types.map((t) => <TR key={t.jobType}><TD>{jobLabel(t.jobType)}</TD><TD numeric>{t.total}</TD><TD numeric>{t.succeeded}</TD><TD numeric>{t.failed}</TD><TD numeric>{percentText(t.failureRate)}</TD><TD numeric>{msText(t.processing.p50Ms)}</TD><TD numeric>{msText(t.processing.p95Ms)}</TD><TD numeric>{t.processing.samples}</TD></TR>)}</TBody>
                </Table>
              </TableContainer>
              {d.errors.length ? <ul className="flex flex-wrap gap-2 text-sm" aria-label="실패 코드">{d.errors.map((e) => <li key={`${e.jobType}${e.code}`}><Badge tone="danger">{jobLabel(e.jobType)} · {e.code} {e.count}</Badge></li>)}</ul> : null}
            </div>
          )}
        </QueryState>
      </Panel>
      <Panel title="실제로 쓰인 분석 엔진과 언어 모델" description="저장된 결과에서 읽은 버전입니다.">
        <QueryState query={models} isEmpty={(d) => d.engines.length + d.languageModels.length === 0} empty={{ title: "이 기간에 사용 기록이 없습니다" }}>
          {(d) => (
            <TableContainer label="엔진과 모델">
              <Table>
                <THead><TR><TH>용도</TH><TH>이름</TH><TH>버전</TH><TH numeric>결과</TH><TH>마지막 사용</TH></TR></THead>
                <TBody>
                  {d.engines.map((e) => <TR key={`${e.analysisType}${e.engineName}${e.engineVersion}${e.engineKind}${e.modelVersion}`}><TD>{jobLabel(e.analysisType)}</TD><TD>{e.engineName}</TD><TD>{e.modelVersion ?? e.engineVersion}</TD><TD numeric>{e.results}</TD><TD className="tabular">{formatDateTime(e.lastUsedAt)}</TD></TR>)}
                  {d.languageModels.map((m) => <TR key={`${m.feature}${m.modelId}${m.isMock}`}><TD>{m.feature === "COPILOT" ? "Copilot" : "지식 검색"}</TD><TD>{m.modelId} {m.isMock ? <Badge tone="warning">테스트용 모의 출력</Badge> : null}</TD><TD>–</TD><TD numeric>{m.runs}</TD><TD className="tabular">{formatDateTime(m.lastUsedAt)}</TD></TR>)}
                </TBody>
              </Table>
            </TableContainer>
          )}
        </QueryState>
      </Panel>
    </div>
  );
}
