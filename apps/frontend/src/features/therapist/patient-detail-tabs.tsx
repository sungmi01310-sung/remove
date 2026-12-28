"use client";

import Link from "next/link";
import { useState } from "react";
import { JointMetricTable } from "@/components/ai/joint-metric-table";
import { MeasurementQuality } from "@/components/ai/measurement-quality";
import { PoseCanvas } from "@/components/ai/pose-canvas";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LazyTimeSeriesChart } from "@/components/charts/lazy";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { DemoNotice } from "@/components/ui/demo-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { Metric } from "@/components/ui/metric";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs } from "@/components/ui/tabs";
import { cn } from "@/lib/cn";
import { POSTURE_METRIC_LABELS } from "@/mocks/assessments";
import type { ConsultationRecord, FeedbackItem, GaitAnalysisDetail, MotionSessionDetail, PatientRecord, PostureAssessmentDetail, RehabPlanRecord, ReportDetail, ScheduleItem, TherapyNoteRecord, ExerciseTemplateRecord } from "@/types/domain";
import { formatDate, formatDateTime, formatDuration, formatPercent } from "@/utils/format";

export interface PatientDetailData {
  patient: PatientRecord;
  posture: PostureAssessmentDetail[];
  sessions: MotionSessionDetail[];
  gait: GaitAnalysisDetail[];
  consultations: ConsultationRecord[];
  notes: TherapyNoteRecord[];
  plans: RehabPlanRecord[];
  reports: ReportDetail[];
  schedules: ScheduleItem[];
  feedback: FeedbackItem[];
  templates: ExerciseTemplateRecord[];
}

const DIR_LABEL = { FRONT: "정면", SIDE: "측면", BACK: "후면" } as const;

function Source({ text }: { text: string }) {
  return <p className="text-[12px] text-ink-3">출처: {text}</p>;
}

export function PatientDetailTabs(d: PatientDetailData) {
  const [tab, setTab] = useState("overview");
  const [dir, setDir] = useState<"FRONT" | "SIDE" | "BACK">("FRONT");
  const [sessionId, setSessionId] = useState(d.sessions.find((s) => s.status === "COMPLETED")?.id ?? d.sessions[0]?.id);
  const frontSorted = d.posture.filter((p) => p.captureDirection === "FRONT").sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const latestFront = frontSorted[0];
  const prevFront = frontSorted[1];
  const byDir = d.posture.filter((p) => p.captureDirection === dir).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const shownPosture = byDir[0];
  const session = d.sessions.find((s) => s.id === sessionId);
  const activePlan = d.plans.find((p) => p.status === "ACTIVE");
  const tplName = (id: string) => d.templates.find((t) => t.id === id)?.name ?? "운동";

  const items = [
    { id: "overview", label: "개요" },
    { id: "posture", label: "자세 측정", meta: <span className="tabular text-[12px] text-ink-3">{d.posture.length}</span> },
    { id: "motion", label: "운동 기록", meta: <span className="tabular text-[12px] text-ink-3">{d.sessions.length}</span> },
    { id: "gait", label: "보행 분석" },
    { id: "notes", label: "상담 및 치료 일지" },
    { id: "plan", label: "재활 계획" },
    { id: "reports", label: "리포트" },
  ];

  return (
    <Tabs items={items} value={tab} onValueChange={setTab} ariaLabel="환자 상세 정보">
      {(id) => {
        switch (id) {
          case "overview":
            return (
              <div className="grid gap-5 lg:grid-cols-3">
                <section className="rounded-lg border border-line bg-surface p-5 lg:col-span-2" aria-labelledby="ov-metrics">
                  <h3 id="ov-metrics" className="text-[15px] font-bold text-navy">최근 측정값</h3>
                  {latestFront ? (
                    <>
                      <p className="tabular mt-1 text-[13px] text-ink-2">정면 · {formatDateTime(latestFront.capturedAt)}{prevFront ? ` (이전 ${formatDate(prevFront.capturedAt)} 대비)` : ""}</p>
                      <dl className="mt-4 grid grid-cols-2 gap-5 sm:grid-cols-4">
                        {["SHOULDER_TILT", "PELVIS_TILT", "RIGHT_ELBOW_ANGLE", "RIGHT_KNEE_ANGLE"].map((code) => {
                          const m = latestFront.metrics.find((x) => x.metricCode === code);
                          const p = prevFront?.metrics.find((x) => x.metricCode === code);
                          return <Metric key={code} label={POSTURE_METRIC_LABELS[code]!} value={m?.value ?? null} unit="deg" delta={p ? (m?.value != null && p.value != null ? m.value - p.value : null) : undefined} />;
                        })}
                      </dl>
                      <Source text={latestFront.origin.source} />
                    </>
                  ) : (
                    <EmptyState className="mt-3" title="측정 기록이 없습니다" description="초기 측정을 진행하세요." />
                  )}
                </section>
                <section className="rounded-lg border border-line bg-surface p-5" aria-labelledby="ov-schedule">
                  <h3 id="ov-schedule" className="text-[15px] font-bold text-navy">예정 일정</h3>
                  <ul className="mt-3 flex flex-col divide-y divide-line">
                    {d.schedules.filter((s) => s.status === "SCHEDULED").slice(0, 4).map((s) => (
                      <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                        <span className="text-ink">{s.title}</span>
                        <span className="tabular shrink-0 text-ink-2">{formatDateTime(s.scheduledAt)}</span>
                      </li>
                    ))}
                    {d.schedules.filter((s) => s.status === "SCHEDULED").length === 0 ? <li className="py-3 text-sm text-ink-3">예정된 일정이 없습니다.</li> : null}
                  </ul>
                </section>
                <section className="rounded-lg border border-line bg-surface p-5 lg:col-span-2" aria-labelledby="ov-sessions">
                  <h3 id="ov-sessions" className="text-[15px] font-bold text-navy">수행 기록 (최근)</h3>
                  <ul className="mt-3 divide-y divide-line">
                    {d.sessions.slice(0, 5).map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
                        <span className="tabular w-36 text-ink-2">{s.startedAt ? formatDateTime(s.startedAt) : "—"}</span>
                        <span className="min-w-[10rem] flex-1 font-medium text-ink">{s.exerciseName}</span>
                        <span className="tabular text-ink">{s.detectedRepetitions ?? "—"} / {s.targetRepetitionsSnapshot}회</span>
                        <StatusBadge kind="session" status={s.status} />
                      </li>
                    ))}
                    {d.sessions.length === 0 ? <li className="py-3 text-sm text-ink-3">수행 기록이 없습니다.</li> : null}
                  </ul>
                </section>
                <section className="rounded-lg border border-line bg-surface p-5" aria-labelledby="ov-notes">
                  <h3 id="ov-notes" className="text-[15px] font-bold text-navy">치료사 기록</h3>
                  <ul className="mt-3 flex flex-col gap-3">
                    {d.feedback.map((f) => (
                      <li key={f.id} className="text-sm">
                        <p className="leading-relaxed text-ink">{f.body}</p>
                        <p className="tabular mt-1 text-[12px] text-ink-2">{f.therapistName} · {formatDateTime(f.createdAt)}</p>
                      </li>
                    ))}
                    {d.feedback.length === 0 ? <li className="text-sm text-ink-3">작성된 피드백이 없습니다.</li> : null}
                  </ul>
                </section>
              </div>
            );
          case "posture":
            return (
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap gap-2" role="group" aria-label="촬영 방향">
                  {(["FRONT", "SIDE", "BACK"] as const).map((k) => (
                    <button key={k} type="button" aria-pressed={dir === k} onClick={() => setDir(k)} className={cn("min-h-10 rounded-md border px-4 text-sm font-semibold", dir === k ? "border-navy bg-navy text-white" : "border-line-strong bg-surface text-ink")}>
                      {DIR_LABEL[k]} <span className="tabular font-normal opacity-80">({d.posture.filter((p) => p.captureDirection === k).length})</span>
                    </button>
                  ))}
                </div>
                {shownPosture ? (
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
                    <figure className="flex flex-col gap-2">
                      <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-lg bg-[#0B1626]">
                        <PoseCanvas landmarks={shownPosture.landmarks} highlight={[11, 12, 23, 24]} referenceLines={dir !== "SIDE"} demoLabel="DEMO SKELETON" />
                      </div>
                      <figcaption className="text-[12.5px] text-ink-2">{DIR_LABEL[dir]} 측정 이미지 자리 — 원본 영상 대신 관절 좌표만 표시 (시연 좌표)</figcaption>
                    </figure>
                    <div className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[15px] font-bold text-navy">{DIR_LABEL[dir]} 측정 · <span className="tabular">{formatDateTime(shownPosture.capturedAt)}</span></h3>
                        <Link href={`/therapist/assessments/${shownPosture.id}`} className="text-sm font-semibold text-primary hover:underline">측정 상세</Link>
                      </div>
                      <JointMetricTable metrics={shownPosture.metrics} previous={byDir[1]?.metrics} labels={POSTURE_METRIC_LABELS} caption={`${DIR_LABEL[dir]} 자세 지표`} />
                      <MeasurementQuality validFrameRatio={shownPosture.validFrameRatio} qualityScore={shownPosture.qualityScore} />
                      <Source text={`${shownPosture.origin.source} · 알고리즘 ${shownPosture.algorithmVersion}`} />
                    </div>
                  </div>
                ) : (
                  <EmptyState title={`${DIR_LABEL[dir]} 측정 기록이 없습니다`} />
                )}
              </div>
            );
          case "motion":
            return d.sessions.length ? (
              <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
                <div role="region" aria-label="운동 세션 목록" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
                  <table className="w-full min-w-[560px] text-left text-sm">
                    <caption className="sr-only">운동 세션 목록 — 행을 선택하면 시계열을 표시합니다</caption>
                    <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2">일시</th><th scope="col" className="px-4 py-2">운동</th><th scope="col" className="px-4 py-2 text-right">시간</th><th scope="col" className="px-4 py-2 text-right">횟수</th><th scope="col" className="px-4 py-2 text-right">품질</th><th scope="col" className="px-4 py-2">상태</th></tr></thead>
                    <tbody className="divide-y divide-line">
                      {d.sessions.map((s) => {
                        const ratio = s.totalFrameCount ? (s.validFrameCount ?? 0) / s.totalFrameCount : null;
                        return (
                          <tr key={s.id} className={cn(s.id === sessionId && "bg-primary-50")}>
                            <td className="px-4 py-2.5">
                              <button type="button" onClick={() => setSessionId(s.id)} aria-pressed={s.id === sessionId} className="tabular text-left font-semibold text-primary hover:underline">{s.startedAt ? formatDateTime(s.startedAt) : "—"}</button>
                            </td>
                            <td className="px-4 py-2.5 text-ink">{s.exerciseName}</td>
                            <td className="tabular px-4 py-2.5 text-right">{formatDuration(s.durationMs)}</td>
                            <td className="tabular px-4 py-2.5 text-right">{s.detectedRepetitions ?? "미확정"} / {s.targetRepetitionsSnapshot}</td>
                            <td className="tabular px-4 py-2.5 text-right">{formatPercent(ratio)}</td>
                            <td className="px-4 py-2.5"><StatusBadge kind="session" status={s.status} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {session ? (
                  <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-5">
                    {session.failureReason ? <p className="rounded-md bg-danger-50 px-3 py-2 text-[13px] text-[#7f1d1d]">실패 사유: {session.failureReason}</p> : null}
                    <ChartFrame
                      title={`동작 시계열 — ${session.exerciseName}`}
                      description={`${session.trackedJointLabel} 각도(°) / 경과 시간(초)`}
                      source={session.origin.source}
                      period={session.startedAt ? formatDateTime(session.startedAt) : "—"}
                      table={{ caption: "세션 각도 (1초 간격)", columns: ["초", "각도(°)"], rows: session.angleSeries.filter((s) => s.tMs % 1000 === 0).map((s) => [s.tMs / 1000, s.angle ?? "인식 안 됨"]) }}
                    >
                      <LazyTimeSeriesChart samples={session.angleSeries} label={session.trackedJointLabel} targetAngle={session.analysisConfigSnapshot.targetAngle} startAngle={session.analysisConfigSnapshot.startAngle} />
                    </ChartFrame>
                    <MeasurementQuality validFrameRatio={session.totalFrameCount ? (session.validFrameCount ?? 0) / session.totalFrameCount : null} compact />
                  </div>
                ) : null}
              </div>
            ) : (
              <EmptyState title="운동 기록이 없습니다" />
            );
          case "gait":
            return d.gait.length ? (
              <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-5">
                {d.gait.map((g) => (
                  <div key={g.assessmentId} className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line pb-3 text-sm last:border-0">
                    <span className="tabular font-semibold">{formatDate(g.capturedAt)}</span>
                    <span>걸음 {g.result.assessedStepCount}</span>
                    <span>분당 {g.result.cadenceEstimate}걸음</span>
                    <span>좌/우 주기 {g.result.leftCycleDurationMs}/{g.result.rightCycleDurationMs}ms</span>
                  </div>
                ))}
                <ButtonLink href="/therapist/gait" variant="secondary" size="sm" className="self-start">보행 분석 화면에서 보기</ButtonLink>
              </div>
            ) : (
              <EmptyState title="보행 분석 기록이 없습니다" description="보행 연습 프로그램 환자(예: DEMO-P-003)에서 시연 데이터를 확인할 수 있습니다." />
            );
          case "notes":
            return (
              <div className="flex flex-col gap-3">
                {d.consultations.length === 0 ? <EmptyState title="상담 기록이 없습니다" /> : null}
                {d.consultations.map((c) => {
                  const note = d.notes.find((n) => n.consultationId === c.id);
                  return (
                    <Link key={c.id} href={`/therapist/consultations/${c.id}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-4 hover:border-primary">
                      <span className="font-mono text-[12.5px] text-ink-2">{c.sessionCode}</span>
                      <span className="tabular font-semibold text-ink">{formatDateTime(c.startedAt ?? c.scheduledAt)}</span>
                      <span className="text-sm text-ink-2">원문 {c.segments.length}구간</span>
                      <span className="ml-auto">{note ? <StatusBadge kind="note" status={note.status} /> : <Badge>일지 없음</Badge>}</span>
                    </Link>
                  );
                })}
              </div>
            );
          case "plan":
            return activePlan ? (
              <div className="rounded-lg border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[16px] font-bold text-navy">{activePlan.title} <span className="font-mono text-[12px] text-ink-2">v{activePlan.version}</span></h3>
                  <div className="flex gap-2"><StatusBadge kind="plan" status={activePlan.status} /><ButtonLink href={`/therapist/plans/${activePlan.id}`} size="sm" variant="secondary">계획 보기·수정</ButtonLink></div>
                </div>
                <p className="tabular mt-1 text-sm text-ink-2">{formatDate(activePlan.startDate!)} ~ {formatDate(activePlan.endDate!)}</p>
                <ol className="mt-4 divide-y divide-line">
                  {activePlan.items.map((it) => (
                    <li key={it.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
                      <span className="tabular w-6 font-bold text-navy">{it.sortOrder}</span>
                      <span className="flex-1 font-medium text-ink">{tplName(it.exerciseTemplateId)}</span>
                      <span className="tabular text-ink">{it.targetSets}세트 × {it.targetRepetitions != null ? `${it.targetRepetitions}회` : `${it.targetDurationSeconds}초`}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <EmptyState title="진행 중인 계획이 없습니다" action={<ButtonLink href={`/therapist/plans/new?patient=${d.patient.id}`} size="sm">계획 등록</ButtonLink>} />
            );
          case "reports":
            return d.reports.length ? (
              <ul className="flex flex-col gap-2">
                {d.reports.map((r) => (
                  <li key={r.id}>
                    <Link href={`/therapist/reports/${r.id}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-4 hover:border-primary">
                      <span className="font-semibold text-ink">{r.title}</span>
                      <span className="tabular text-sm text-ink-2">{formatDate(r.periodStart)} ~ {formatDate(r.periodEnd)}</span>
                      <span className="ml-auto"><StatusBadge kind="report" status={r.status} /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="리포트가 없습니다" />
            );
          default:
            return null;
        }
      }}
    </Tabs>
  );
}

export function PatientDemoNotice() {
  return <DemoNotice>가상 환자의 시연 데이터입니다. 실제 환자 정보 조회 API는 인증(STEP 05)·권한 검사 이후 STEP 06에서 연결합니다.</DemoNotice>;
}
