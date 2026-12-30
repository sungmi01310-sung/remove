"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { ExerciseResultDetail, ExerciseResultSummary, ExerciseReviewDecision } from "@remove/shared-types";
import { BarChart } from "@/components/charts/bar-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { CONTEXT, SERIES } from "@/components/charts/palette";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Textarea } from "@/components/ui/textarea";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { exerciseApi, exerciseKeys } from "../api/exercise.api";
import {
  COMPARE_METRIC_LABEL,
  COMPARISON_LABEL,
  CONVENTION_LABEL,
  EXERCISE_LABEL,
  EXERCISE_VIEW_LABEL,
  METRIC_NAME,
  QUALITY_LABEL,
  REFERENCE_SOURCE_LABEL,
  REFERENCE_STATUS_LABEL,
  REP_STATUS_LABEL,
  REVIEW_LABEL,
  SIDE_LABEL,
  flagText,
  fmtDeg,
  fmtDps,
  fmtSec,
} from "../constants/exercise-labels";
import { AngleTimeSeriesChart, AngularVelocityChart, ReferenceComparisonChart, toAngleRows, toDtwRows } from "./exercise-charts";

const fmtNum = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(3));
const qualityTone = (s: string) => (s === "VALID" ? "success" : s === "LIMITED" ? "warning" : "neutral");

/** 반복 횟수 표시: 판정 불가면 0이 아니라 「판정 불가」 */
export const countText = (r: Pick<ExerciseResultSummary, "countStatus" | "repetitionCount">) => (r.countStatus === "DETERMINED" && r.repetitionCount !== null ? `${r.repetitionCount}회` : "판정 불가");

/**
 * STEP 10 운동 동작 분석 결과. 서버(Python) 분석이 끝난 결과만 표시한다.
 * 영상 평면 2D 각도·반복 인식 결과이며 진단·정상 여부·점수·처방이 아니다. 환자는 치료사가 공개한 결과만 본다.
 */
export function ExerciseResultsPanel({ patientId, isTherapist }: { patientId?: string; isTherapist: boolean }) {
  const { orgId } = useOrg();
  const subject = patientId ?? "me";
  const list = useQuery({ queryKey: exerciseKeys.results(orgId, subject), queryFn: () => (patientId ? exerciseApi.forPatient(patientId) : exerciseApi.mine()) });
  const [selected, setSelected] = useState<string | null>(null);
  const current = selected ?? list.data?.[0]?.id ?? null;
  return (
    <Panel title="운동 동작 분석 결과" description={isTherapist ? "저장된 좌표로 서버에서 계산한 관절 각도·반복 인식 결과입니다. 검토 후 환자에게 공개할 수 있습니다." : "치료사가 검토 후 공개한 분석 결과입니다."}>
      <div className="flex flex-col gap-5" data-testid="exercise-results">
        <Alert tone="info" title="영상에 투영된 관절 위치로 계산한 2D 각도와 반복 인식 결과입니다.">
          관절 가동 범위를 각도계로 잰 값이 아니며, 운동 수행의 정상 여부를 판정하거나 점수를 매기지 않습니다. 반복 인식 기준은 엔지니어링 설정입니다.
        </Alert>
        {list.isError ? <Alert tone="danger" title="결과를 불러오지 못했습니다." /> : null}
        {list.data && list.data.length === 0 ? <p className="text-sm text-ink-3">{isTherapist ? "아직 분석 결과가 없습니다. 완료된 운동 기록에서 「동작 분석 요청」을 누르세요." : "공개된 분석 결과가 없습니다."}</p> : null}
        {list.data && list.data.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" data-testid="exercise-result-list">
              <thead className="text-left text-ink-3">
                <tr>
                  {["분석 시각", "운동", "측면 · 방향", "반복", "데이터", "기준 비교", "검토", "공개", ""].map((h) => (
                    <th key={h} className="py-2 pr-3 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((r) => (
                  <tr key={r.id} className={r.id === current ? "bg-primary-50" : undefined}>
                    <td className="py-2 pr-3 tabular-nums">{formatDateTime(r.createdAt)}</td>
                    <td className="py-2 pr-3">{EXERCISE_LABEL[r.exerciseType]}</td>
                    <td className="py-2 pr-3">
                      {SIDE_LABEL[r.analyzedBodySide]} · {EXERCISE_VIEW_LABEL[r.captureView].split("(")[0]}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{countText(r)}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={qualityTone(r.qualityStatus)}>{QUALITY_LABEL[r.qualityStatus]}</Badge>
                    </td>
                    <td className="py-2 pr-3">{REFERENCE_STATUS_LABEL[r.referenceComparisonStatus] ?? r.referenceComparisonStatus}</td>
                    <td className="py-2 pr-3">{REVIEW_LABEL[r.reviewStatus]}</td>
                    <td className="py-2 pr-3">{r.publication === "PUBLISHED" ? "공개" : "비공개"}</td>
                    <td className="py-2 pr-3">
                      <Button size="sm" variant="ghost" onClick={() => setSelected(r.id)}>
                        보기
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {current ? <ExerciseResultDetailView key={current} id={current} isTherapist={isTherapist} history={list.data ?? []} subject={subject} /> : null}
      </div>
    </Panel>
  );
}

function ExerciseResultDetailView({ id, isTherapist, history, subject }: { id: string; isTherapist: boolean; history: ExerciseResultSummary[]; subject: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: exerciseKeys.detail(orgId, id), queryFn: () => exerciseApi.detail(id) });
  const ts = useQuery({ queryKey: exerciseKeys.timeSeries(orgId, id), queryFn: () => exerciseApi.timeSeries(id), enabled: Boolean(q.data?.timeSeriesAvailable), retry: false });
  const [note, setNote] = useState("");
  const refresh = (d: ExerciseResultDetail) => {
    qc.setQueryData(exerciseKeys.detail(orgId, id), d);
    void qc.invalidateQueries({ queryKey: exerciseKeys.results(orgId, subject) });
  };
  const review = useMutation({ mutationFn: (decision: ExerciseReviewDecision) => exerciseApi.review(id, decision, note), onSuccess: (d) => (setNote(""), refresh(d)), onError: () => toast.error("검토를 저장하지 못했습니다.") });
  const publish = useMutation({ mutationFn: () => exerciseApi.publish(id), onSuccess: refresh, onError: () => toast.error("공개하지 못했습니다. 검토 완료 상태인지 확인하세요.") });
  const rows = useMemo(() => (ts.data ? toAngleRows(ts.data.timeSeries) : []), [ts.data]);

  if (q.isError) return <Alert tone="danger" title="결과 상세를 불러오지 못했습니다." />;
  if (!q.data) return <p className="text-sm text-ink-3">결과 불러오는 중…</p>;
  const d = q.data;
  const a = d.analysis;
  const metric = METRIC_NAME[a.jointAngleSummary.primaryMetric] ?? a.jointAngleSummary.primaryMetric;
  const mr = a.movementRangeSummary.smoothed;
  const obs = a.observationSummary;
  const period = `기록 ${fmtSec(obs.recordingDurationMs)} · 분석 ${fmtSec(obs.analyzedDurationMs)}`;
  const reps = a.repetitions;
  const repRows = reps.map((r) => ({ k: r.countedNumber !== null ? `#${r.countedNumber}` : `(${r.repetitionIndex + 1})`, range: r.observedAngleRange, duration: r.durationMs / 1000, status: REP_STATUS_LABEL[r.status] }));
  const qualityRows = [
    { k: "유효(측정)", n: obs.validAngleFrames },
    { k: "보간", n: obs.interpolatedFrames },
    ...Object.entries(obs.invalidReasons).map(([k, n]) => ({ k: flagText(k), n })),
  ];

  return (
    <div className="flex flex-col gap-5 border-t border-line pt-5" data-testid="exercise-result-detail">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] md:grid-cols-4">
        <Item k="분석 시각" v={formatDateTime(d.createdAt)} />
        <Item k="운동 · 측면" v={`${EXERCISE_LABEL[d.exerciseType]} · ${SIDE_LABEL[d.analyzedBodySide]}`} />
        <Item k="촬영 방향(사용자 선택)" v={EXERCISE_VIEW_LABEL[d.captureView]} />
        <Item k="데이터 상태" v={<Badge tone={qualityTone(a.qualityStatus)}><span data-testid="exercise-quality-status">{QUALITY_LABEL[a.qualityStatus]}</span></Badge>} />
        <Item k="반복 횟수" v={<span className="font-semibold" data-testid="exercise-rep-count">{countText(a.repetitionSummary)}</span>} />
        <Item k="반복 상태" v={`완료 ${a.repetitionSummary.completed} · 부분 ${a.repetitionSummary.partial} · 중단 ${a.repetitionSummary.interrupted} · 제외 ${a.repetitionSummary.rejected}`} />
        <Item k={`관찰 각도 범위(${metric})`} v={<span data-testid="exercise-range">{mr.observedAngleRange !== null ? `${fmtDeg(mr.observedAngleRange)} (${fmtDeg(mr.minimumAngle)} ~ ${fmtDeg(mr.maximumAngle)})` : `측정 불가${mr.unavailableReason ? ` — ${flagText(mr.unavailableReason)}` : ""}`}</span>} />
        <Item k="최대 각속도(평활)" v={fmtDps(a.angularVelocitySummary.smoothed.peakAbsoluteAngularVelocity)} />
        <Item k="각도 규약" v={CONVENTION_LABEL[a.jointAngleSummary.metrics[0]?.angleConvention ?? ""] ?? a.jointAngleSummary.metrics[0]?.angleConvention ?? "—"} />
        <Item k="알고리즘 · 정의" v={`${d.engineName} ${a.algorithmVersion} · 정의 ${a.definitionVersion}${a.thresholdSource === "DEMO_ENGINEERING_CONFIG" ? " (데모 설정)" : ""}`} />
        <Item k="좌표 · 분석 출처" v={`${a.inputSource === "CLIENT_MODEL" ? "브라우저 모델" : a.inputSource} ${a.inputModelProvenance.poseModelVariant} · 서버 기하 계산`} />
        <Item k="검토 · 공개" v={`${REVIEW_LABEL[d.reviewStatus]} · ${d.publication === "PUBLISHED" ? "공개" : "비공개"}`} />
      </dl>
      {a.repetitionSummary.notDeterminableReason ? <Alert tone="warning" title={`반복 횟수를 판정할 수 없습니다: ${flagText(a.repetitionSummary.notDeterminableReason)}`} /> : null}

      {d.timeSeriesAvailable ? (
        ts.isError ? (
          <Alert tone="danger" title="시계열을 불러오지 못했습니다(저장소 무결성 확인 실패 또는 일시 장애)." />
        ) : !ts.data ? (
          <p className="text-sm text-ink-3">시계열 불러오는 중…</p>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            <ChartFrame
              title={`A. ${metric} 시계열`}
              description="세로축 각도(°) · 음영 = 인식한 반복 구간(파랑 완료, 회색 부분·중단·제외) · 측정 불가 프레임은 선을 끊음"
              source="저장된 좌표로 서버에서 계산(SERVER_GEOMETRY)"
              period={period}
              legend={[
                { label: "원본 각도", color: CONTEXT },
                { label: `평활 각도(${a.jointAngleSummary.smoothingMethod})`, color: SERIES[0] },
              ]}
              empty={rows.every((r) => r.raw === null && r.smoothed === null)}
              emptyText="측정된 각도가 없습니다"
              table={{ caption: "각도 시계열", columns: ["시간(초)", "원본(°)", "평활(°)"], rows: rows.map((r) => [r.t, r.raw ?? "측정 불가", r.smoothed ?? "—"]) }}
            >
              <AngleTimeSeriesChart rows={rows} repetitions={reps} />
            </ChartFrame>
            <ChartFrame
              title="B. 각속도"
              description="세로축 °/s · 평활 각도의 시간 미분(실제 타임스탬프 기준)"
              source="서버 계산"
              period={period}
              empty={rows.every((r) => r.velocity === null)}
              emptyText="각속도를 계산할 수 있는 구간이 없습니다"
              table={{ caption: "각속도 시계열", columns: ["시간(초)", "각속도(°/s)"], rows: rows.map((r) => [r.t, r.velocity ?? "—"]) }}
            >
              <AngularVelocityChart rows={rows} />
            </ChartFrame>
          </div>
        )
      ) : (
        <p className="text-sm text-ink-3">이 결과에는 저장된 시계열이 없습니다.</p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <ChartFrame
          title="C. 반복별 관찰 각도 범위"
          description="세로축 각도(°) · 반복마다 최대 − 최소(평활 각도)"
          source="서버 반복 분할"
          period={period}
          height={220}
          empty={repRows.length === 0}
          emptyText="인식된 반복이 없습니다"
          table={{ caption: "반복별 범위", columns: ["반복", "범위(°)", "상태"], rows: repRows.map((r) => [r.k, r.range ?? "—", r.status]) }}
        >
          <BarChart data={repRows.map((r) => ({ k: r.k, range: r.range }))} categoryKey="k" series={[{ key: "range", label: "범위", color: SERIES[0] }]} xLabel="반복" yLabel="각도 (°)" yUnit="°" />
        </ChartFrame>
        <ChartFrame
          title="D. 반복 시간"
          description="세로축 초 · 반복 시작~끝"
          source="서버 반복 분할"
          period={period}
          height={220}
          empty={repRows.length === 0}
          emptyText="인식된 반복이 없습니다"
          table={{ caption: "반복 시간", columns: ["반복", "시간(초)", "상태"], rows: repRows.map((r) => [r.k, r.duration, r.status]) }}
        >
          <BarChart data={repRows.map((r) => ({ k: r.k, duration: Math.round(r.duration * 100) / 100 }))} categoryKey="k" series={[{ key: "duration", label: "시간", color: SERIES[0] }]} xLabel="반복" yLabel="시간 (초)" yUnit="초" />
        </ChartFrame>
      </div>

      <RepetitionTable detail={d} />
      <ReferenceSection detail={d} />

      <ChartFrame
        title="F. 관찰 품질"
        description={`전체 ${obs.totalFrames}프레임 · 관찰 비율 ${obs.observationCoverage !== null ? `${Math.round(obs.observationCoverage * 100)}%` : "—"} · 실제 기록 ${obs.observedFps !== null ? `${obs.observedFps.toFixed(1)} FPS` : "—"} · 구간 ${obs.segmentCount}개(분석 가능 ${obs.analyzableSegmentCount})`}
        source="서버 품질 검증(기술적 기준 — 의료 판정 아님)"
        period={period}
        height={200}
        table={{ caption: "관찰 품질", columns: ["구분", "프레임 수"], rows: qualityRows.map((r) => [r.k, r.n]) }}
      >
        <BarChart data={qualityRows} categoryKey="k" series={[{ key: "n", label: "프레임", color: SERIES[0] }]} xLabel="구분" yLabel="프레임" yUnit="개" />
      </ChartFrame>

      <div className="flex flex-wrap gap-2 text-[12.5px]" data-testid="exercise-flags">
        <span className="text-ink-3">품질 사유:</span>
        {a.qualityFlags.length ? a.qualityFlags.map((f) => <Badge key={f} tone="neutral">{flagText(f)}</Badge>) : <span>없음</span>}
      </div>
      <div className="text-[12.5px] text-ink-2" data-testid="exercise-limitations">
        <p className="font-semibold text-ink-3">측정 한계</p>
        <ul className="list-disc pl-5">
          {a.limitations.map((l) => (
            <li key={l}>{flagText(l)}</li>
          ))}
        </ul>
      </div>

      <ComparisonSection id={id} history={history} current={d} />

      {isTherapist ? (
        <section className="flex flex-col gap-3 rounded-lg border border-line p-4" aria-label="치료사 검토" data-testid="exercise-review">
          <h3 className="text-[15px] font-semibold text-ink">치료사 검토</h3>
          <p className="text-[12.5px] text-ink-3">검토는 촬영 조건·반복 인식 품질 확인 기록이며 임상적 유효성 인증이 아닙니다. 알고리즘 결과와 운동 수행 기록·재활 계획은 바뀌지 않습니다.</p>
          {d.reviews.length ? (
            <ul className="text-[12.5px] text-ink-2">
              {d.reviews.map((r) => (
                <li key={r.id}>
                  {formatDateTime(r.createdAt)} · {r.reviewerName} · {REVIEW_LABEL[r.decision]}
                  {r.note ? ` — ${r.note}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          <Textarea aria-label="검토 메모" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="촬영 조건·반복 인식 확인 메모(선택)" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => review.mutate("REVIEWED")} disabled={review.isPending} data-testid="exercise-review-approve">
              검토 완료
            </Button>
            <Button size="sm" variant="secondary" onClick={() => review.mutate("REJECTED")} disabled={review.isPending}>
              검토 제외
            </Button>
            <Button size="sm" variant="secondary" onClick={() => publish.mutate()} disabled={publish.isPending || d.publication === "PUBLISHED" || d.reviewStatus !== "REVIEWED"} data-testid="exercise-publish">
              {d.publication === "PUBLISHED" ? "공개됨" : "환자에게 공개"}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-3">{k}</dt>
      <dd className="text-ink">{v}</dd>
    </div>
  );
}

/** 반복 목록: 상태·시간·범위·각속도·관찰 비율·사유 */
export function RepetitionTable({ detail }: { detail: ExerciseResultDetail }) {
  const reps = detail.analysis.repetitions;
  if (!reps.length) return <p className="text-sm text-ink-3">인식된 반복이 없습니다.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]" data-testid="exercise-rep-table">
        <caption className="sr-only">반복 목록</caption>
        <thead className="text-left text-ink-3">
          <tr>
            {["반복", "상태", "시작~끝", "시간(올림·유지·내림)", "최소~최대", "범위", "평균 각속도", "관찰 비율", "사유"].map((h) => (
              <th key={h} className="py-2 pr-3 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {reps.map((r) => (
            <tr key={r.repetitionIndex} data-testid="exercise-rep-row" data-status={r.status}>
              <td className="py-2 pr-3 font-semibold">{r.countedNumber !== null ? `#${r.countedNumber}` : "—"}</td>
              <td className="py-2 pr-3">
                <Badge tone={r.status === "COMPLETED" ? "success" : "neutral"}>{REP_STATUS_LABEL[r.status]}</Badge>
              </td>
              <td className="py-2 pr-3 tabular-nums">
                {(r.startedAtMs / 1000).toFixed(2)}~{(r.endedAtMs / 1000).toFixed(2)}초
              </td>
              <td className="py-2 pr-3 tabular-nums">
                {fmtSec(r.durationMs)} ({fmtSec(r.ascentDurationMs)} · {fmtSec(r.peakHoldDurationMs)} · {fmtSec(r.descentDurationMs)})
              </td>
              <td className="py-2 pr-3 tabular-nums">
                {fmtDeg(r.minimumAngle)} ~ {fmtDeg(r.maximumAngle)}
              </td>
              <td className="py-2 pr-3 tabular-nums">{fmtDeg(r.observedAngleRange)}</td>
              <td className="py-2 pr-3 tabular-nums">{fmtDps(r.meanAbsoluteAngularVelocity)}</td>
              <td className="py-2 pr-3 tabular-nums">{r.observationCoverage !== null ? `${Math.round(r.observationCoverage * 100)}%` : "—"}</td>
              <td className="py-2 pr-3 text-[12px] text-ink-2">{r.qualityFlags.map(flagText).join(", ") || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-3">반복 번호는 완료된 반복에만 붙습니다. 부분·중단·제외 반복은 횟수에 포함하지 않습니다.</p>
    </div>
  );
}

/** 그래프 E + 반복별 DTW 거리. 점수(0~100)로 바꾸지 않고 거리 값을 그대로 표시 */
function ReferenceSection({ detail }: { detail: ExerciseResultDetail }) {
  const rc = detail.analysis.referenceComparison;
  const al = rc.alignment;
  const rows = al ? toDtwRows(al.referenceSamples, al.observedSamples, al.sampleIntervalMs) : [];
  return (
    <section className="flex flex-col gap-3" aria-label="기준 동작 비교" data-testid="exercise-reference">
      <h3 className="text-[15px] font-semibold text-ink">
        E. 기준 동작 비교(DTW) <Badge tone={rc.status === "COMPARED" ? "info" : "neutral"}>{REFERENCE_STATUS_LABEL[rc.status] ?? rc.status}</Badge>
      </h3>
      {rc.reference ? (
        <p className="text-[12.5px] text-ink-2">
          기준: {REFERENCE_SOURCE_LABEL[rc.reference.source] ?? rc.reference.source} v{rc.reference.referenceVersion} · {rc.reference.approvalStatus === "TECHNICAL_DEMO_ONLY" ? "기술 시연 전용(치료사 승인 아님)" : rc.reference.approvalStatus} · 체크섬 {rc.reference.checksum.slice(0, 12)}…
        </p>
      ) : null}
      {rc.reasons.length ? <p className="text-[12.5px] text-ink-3">사유: {rc.reasons.map(flagText).join(", ")}</p> : null}
      {rc.status === "COMPARED" ? (
        <>
          <p className="text-[12.5px] text-ink-2">
            정규화 거리(경로 평균 |각도 차| ÷ 특성 척도 {rc.featureScaleDeg}°, 단위 없음) 중앙값 {fmtNum(rc.medianNormalizedDistance)} · 범위 {fmtNum(rc.minNormalizedDistance)} ~ {fmtNum(rc.maxNormalizedDistance)} · 비교 반복 {rc.comparedRepetitionCount}개 · Sakoe-Chiba 창 {Math.round(rc.warpWindowRatio * 100)}%
          </p>
          {al ? (
            <ChartFrame
              title={`기준 동작 vs 반복 #${al.repetitionIndex + 1}`}
              description={`세로축 각도(°) · 두 곡선 모두 ${al.sampleIntervalMs}ms 간격 재표본 · 정렬 경로 ${al.path.length}단계`}
              source="서버 DTW(NumPy 직접 구현)"
              period={`기준 ${fmtSec(rc.referenceDurationMs)}`}
              legend={[
                { label: "기준 동작", color: SERIES[1], dashed: true },
                { label: "관찰 반복", color: SERIES[0] },
              ]}
              height={220}
              table={{ caption: "기준·관찰 표본", columns: ["시간(초)", "기준(°)", "관찰(°)"], rows: rows.map((r) => [r.t, r.reference ?? "—", r.observed ?? "—"]) }}
            >
              <ReferenceComparisonChart rows={rows} />
            </ChartFrame>
          ) : null}
          <table className="w-full text-[13px]" data-testid="exercise-dtw-table">
            <thead className="text-left text-ink-3">
              <tr>
                {["반복", "상태", "원 거리", "정규화 거리", "경로 길이", "시간 차", "범위 차"].map((h) => (
                  <th key={h} className="py-1.5 pr-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rc.repetitions.map((r) => (
                <tr key={r.repetitionIndex}>
                  <td className="py-1.5 pr-3">{r.repetitionIndex + 1}</td>
                  <td className="py-1.5 pr-3">{REFERENCE_STATUS_LABEL[r.status] ?? r.status}{r.reason ? ` (${flagText(r.reason)})` : ""}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmtNum(r.rawDistance)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmtNum(r.normalizedDistance)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{r.pathLength ?? "—"}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmtSec(r.durationDifferenceMs)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmtDeg(r.rangeDifference)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11.5px] text-ink-3">DTW 거리는 기준 곡선과의 모양 차이를 나타내는 기술적 값이며 운동 정확도 점수나 목표 달성 여부가 아닙니다.</p>
        </>
      ) : null}
    </section>
  );
}

/** 직전 결과와 비교(같은 운동·측면). delta = 현재 − 이전, 의료적 해석 없음 */
function ComparisonSection({ id, history, current }: { id: string; history: ExerciseResultSummary[]; current: ExerciseResultDetail }) {
  const { orgId } = useOrg();
  const hasPrev = history.some((h) => h.id !== id && h.exerciseType === current.exerciseType && Date.parse(h.createdAt) < Date.parse(current.createdAt));
  const cmp = useQuery({ queryKey: exerciseKeys.compare(orgId, id), queryFn: () => exerciseApi.compare(id), enabled: hasPrev, retry: false });
  if (!hasPrev) return <p className="text-sm text-ink-3">비교할 이전 결과가 없습니다.</p>;
  if (cmp.isError) return <p className="text-sm text-ink-3">비교할 수 있는 이전 결과가 없습니다.</p>;
  if (!cmp.data) return null;
  const unit = (u: string, v: number | null) => (v === null ? "—" : u === "deg" ? `${v.toFixed(1)}°` : u === "ms" ? `${(v / 1000).toFixed(2)}초` : u === "count" ? `${v}회` : fmtNum(v));
  return (
    <section className="flex flex-col gap-2" aria-label="이전 결과와 비교" data-testid="exercise-comparison">
      <p className="text-[13px]">
        직전 결과와 비교: <Badge tone={cmp.data.status === "COMPARABLE" ? "success" : cmp.data.status === "COMPARISON_LIMITED" ? "warning" : "neutral"}>{COMPARISON_LABEL[cmp.data.status]}</Badge>{" "}
        <span className="text-ink-3">{cmp.data.reasons.map(flagText).join(", ")}</span>
      </p>
      <table className="w-full text-[13px]">
        <thead className="text-left text-ink-3">
          <tr>
            {["항목", "이전", "현재", "차이(현재−이전)", "비교"].map((h) => (
              <th key={h} className="py-1.5 pr-3 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {cmp.data.metrics.map((m) => (
            <tr key={m.code}>
              <td className="py-1.5 pr-3">{COMPARE_METRIC_LABEL[m.code] ?? m.code}</td>
              <td className="py-1.5 pr-3 tabular-nums">{unit(m.unit, m.previousValue)}</td>
              <td className="py-1.5 pr-3 tabular-nums">{unit(m.unit, m.currentValue)}</td>
              <td className="py-1.5 pr-3 tabular-nums">{m.delta === null ? "—" : `${m.delta >= 0 ? "+" : ""}${unit(m.unit, m.delta)}`}</td>
              <td className="py-1.5 pr-3">
                {COMPARISON_LABEL[m.status]}
                {m.reasons.length ? <span className="text-[11.5px] text-ink-3"> ({m.reasons.map(flagText).join(", ")})</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[12px] text-ink-3">{cmp.data.note}</p>
    </section>
  );
}
