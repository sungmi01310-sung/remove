"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { PostureMetricResult, PostureResultDetail, PostureResultSummary } from "@remove/shared-types";
import { BarChart } from "@/components/charts/bar-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LineChart } from "@/components/charts/line-chart";
import { CONTEXT, SERIES } from "@/components/charts/palette";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PostureXrayView } from "@/features/posture-xray/posture-xray-view";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { postureApi, postureKeys } from "../api/posture.api";
import { COMPARISON_LABEL, METRIC_LABEL, METRIC_STATUS_LABEL, REVIEW_LABEL, SESSION_STATUS_LABEL, VIEW_LABEL, flagLabel, formatMetric, unitLabel } from "../constants/posture-labels";
import { PostureEvidence } from "./posture-evidence";

const fmtNum = (v: number | null, unit: "deg" | "ratio") => (v === null ? "—" : unit === "deg" ? v.toFixed(2) : (v * 100).toFixed(2));
const metricName = (code: string) => METRIC_LABEL[code]?.name ?? code;

/**
 * STEP 09 자세 측정 결과. 서버(Python) 분석이 끝난 결과만 표시한다(임시 수치를 먼저 보여 주지 않음).
 * 영상 기준 기하 측정값이며 진단·정상 범위·점수가 아니다. 환자는 치료사가 공개한 결과만 본다.
 */
export function PostureResultsPanel({ patientId, isTherapist }: { patientId?: string; isTherapist: boolean }) {
  const { orgId } = useOrg();
  const subject = patientId ?? "me";
  const list = useQuery({
    queryKey: postureKeys.results(orgId, subject),
    queryFn: () => (patientId ? postureApi.forPatient(patientId) : postureApi.mine()),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const current = selected ?? list.data?.[0]?.id ?? null;

  return (
    <Panel
      title="자세 측정 결과"
      description={isTherapist ? "저장된 좌표로 서버에서 계산한 영상 기준 측정값입니다. 검토 후 환자에게 공개할 수 있습니다." : "치료사가 검토 후 공개한 측정 결과입니다."}
    >
      <div className="flex flex-col gap-5" data-testid="posture-results">
        <Alert tone="info" title="영상에 투영된 관절 위치로 계산한 기하 측정값입니다.">
          질환·자세 이상을 진단하거나 정상 여부를 판정하지 않습니다. 카메라 높이·거리·기울기에 따라 값이 달라질 수 있습니다.
        </Alert>
        {list.isError ? <Alert tone="danger" title="결과를 불러오지 못했습니다." /> : null}
        {list.data && list.data.length === 0 ? <p className="text-sm text-ink-3">{isTherapist ? "아직 분석 결과가 없습니다. 완료된 기록에서 「자세 분석 요청」을 누르세요." : "공개된 측정 결과가 없습니다."}</p> : null}
        {list.data && list.data.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" data-testid="posture-result-list">
              <thead className="text-left text-ink-3">
                <tr>
                  {["분석 시각", "촬영 방향", "데이터", "검토", "공개", ""].map((h) => (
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
                    <td className="py-2 pr-3">{VIEW_LABEL[r.captureView]}</td>
                    <td className="py-2 pr-3">{SESSION_STATUS_LABEL[r.qualityStatus]}</td>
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
        {current ? <PostureResultDetailView key={current} id={current} isTherapist={isTherapist} history={list.data ?? []} subject={subject} /> : null}
      </div>
    </Panel>
  );
}

/** 같은 촬영 방향의 이전 결과가 있는지 */
const hasEarlier = (history: PostureResultSummary[], current: PostureResultDetail) =>
  history.some((h) => h.captureView === current.captureView && Date.parse(h.createdAt) < Date.parse(current.createdAt));

function PostureResultDetailView({ id, isTherapist, history, subject }: { id: string; isTherapist: boolean; history: PostureResultSummary[]; subject: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: postureKeys.detail(orgId, id), queryFn: () => postureApi.detail(id) });
  const [metric, setMetric] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const hasPrev = q.data ? hasEarlier(history, q.data) : false;
  const cmp = useQuery({ queryKey: postureKeys.compare(orgId, id), queryFn: () => postureApi.compare(id), enabled: hasPrev, retry: false });
  const refresh = (d: PostureResultDetail) => {
    qc.setQueryData(postureKeys.detail(orgId, id), d);
    void qc.invalidateQueries({ queryKey: postureKeys.results(orgId, subject) });
  };
  const review = useMutation({ mutationFn: (decision: "REVIEWED" | "REJECTED") => postureApi.review(id, decision, note), onSuccess: (d) => (setNote(""), refresh(d)), onError: () => toast.error("검토를 저장하지 못했습니다.") });
  const publish = useMutation({ mutationFn: () => postureApi.publish(id), onSuccess: refresh, onError: () => toast.error("공개하지 못했습니다. 검토 완료 상태인지 확인하세요.") });

  if (q.isError) return <Alert tone="danger" title="결과 상세를 불러오지 못했습니다." />;
  if (!q.data) return <p className="text-sm text-ink-3">결과 불러오는 중…</p>;
  const d = q.data;
  const a = d.analysis;
  const selectedCode = metric ?? a.metrics.find((m) => m.value !== null)?.code ?? a.metrics[0]?.code ?? null;
  const sel = a.metrics.find((m) => m.code === selectedCode) ?? null;

  return (
    <div className="flex flex-col gap-5 border-t border-line pt-5" data-testid="posture-result-detail">
      <PostureXrayView analysis={a} comparison={cmp.data} selected={selectedCode} onSelect={setMetric} />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] md:grid-cols-4">
        <Item k="분석 시각" v={formatDateTime(d.createdAt)} />
        <Item k="촬영 시각" v={d.sessionStartedAt ? formatDateTime(d.sessionStartedAt) : "—"} />
        <Item k="촬영 방향(사용자 선택)" v={VIEW_LABEL[a.captureView]} />
        <Item k="데이터 충분성" v={<span data-testid="posture-quality-status">{SESSION_STATUS_LABEL[a.quality.status]}</span>} />
        <Item k="알고리즘" v={`${d.engineName} ${a.algorithmVersion} · 지표 정의 ${a.metricDefinitionVersion} · 품질 설정 ${a.qualityConfigVersion}`} />
        <Item k="좌표 출처" v={`${a.provenance.landmarkSource === "CLIENT_MODEL" ? "브라우저 모델" : a.provenance.landmarkSource} · ${a.provenance.poseModelVariant} ${a.provenance.poseModelVersion}`} />
        <Item k="분석 출처" v="서버 기하 계산(SERVER_GEOMETRY)" />
        <Item k="검토 · 공개" v={`${REVIEW_LABEL[d.reviewStatus]} · ${d.publication === "PUBLISHED" ? "공개" : "비공개"}`} />
      </dl>

      <div className="overflow-x-auto">
        <table className="w-full text-[13px]" data-testid="posture-metric-table">
          <caption className="sr-only">자세 측정 항목별 대표값과 통계</caption>
          <thead className="text-left text-ink-3">
            <tr>
              {["항목", "대표값(중앙값)", "상태", "유효/분석 프레임", "IQR", "MAD", "평균−중앙값", "품질 사유"].map((h) => (
                <th key={h} className="py-2 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {a.metrics.map((m) => (
              <tr key={m.code} className={m.code === selectedCode ? "bg-primary-50" : undefined} data-testid={`metric-${m.code}`}>
                <td className="py-2 pr-3">
                  <button type="button" className="text-left font-semibold text-primary hover:underline" onClick={() => setMetric(m.code)}>
                    {metricName(m.code)}
                  </button>
                  <p className="text-[11.5px] text-ink-3">{METRIC_LABEL[m.code]?.sign ?? m.signDefinition}</p>
                </td>
                <td className="py-2 pr-3 font-semibold tabular-nums" data-testid="metric-value">
                  {formatMetric(m.value, m.unit)}
                </td>
                <td className="py-2 pr-3">
                  <Badge tone={m.qualityStatus === "AVAILABLE" ? "success" : m.qualityStatus === "LIMITED" ? "warning" : "neutral"}>{METRIC_STATUS_LABEL[m.qualityStatus]}</Badge>
                </td>
                <td className="py-2 pr-3 tabular-nums">
                  {m.validSamples}/{m.validSamples + m.invalidSamples}
                  {m.coverageRatio !== null ? ` (${Math.round(m.coverageRatio * 100)}%)` : ""}
                </td>
                <td className="py-2 pr-3 tabular-nums">{fmtNum(m.iqr, m.unit)}</td>
                <td className="py-2 pr-3 tabular-nums">{fmtNum(m.mad, m.unit)}</td>
                <td className="py-2 pr-3 tabular-nums">{fmtNum(m.meanMinusMedian, m.unit)}</td>
                <td className="py-2 pr-3 text-[12px] text-ink-2">{m.qualityFlags.map(flagLabel).join(", ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-[11.5px] text-ink-3">IQR·MAD·평균−중앙값 단위: 각도는 °, 비율은 %p(기준 길이 대비). 측정 불가 항목은 0이 아니라 「측정 불가」로 표시합니다.</p>
      </div>

      <div className="flex flex-wrap gap-2 text-[12.5px]" data-testid="posture-session-flags">
        <span className="text-ink-3">세션 품질:</span>
        <span>
          전체 {a.quality.totalFrames}프레임 · 분석 구간 {a.quality.analysisWindowFrames}프레임 · 유효 {a.quality.framesWithAnyValidMetric}프레임 · 기록 {((a.quality.recordingDurationMs ?? 0) / 1000).toFixed(1)}초
          {a.quality.observedFps ? ` · 실제 기록 ${a.quality.observedFps.toFixed(1)} FPS` : ""}
        </span>
        {a.quality.qualityFlags.map((f) => (
          <Badge key={f} tone="neutral">
            {flagLabel(f)}
          </Badge>
        ))}
      </div>

      {sel ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {a.representativeFrame ? <PostureEvidence frame={a.representativeFrame} metric={sel.code} sessionValue={sel.value} unit={sel.unit} /> : <p className="text-sm text-ink-3">대표 프레임이 없습니다(유효 프레임 없음).</p>}
          <FrameChart detail={d} metric={sel} />
        </div>
      ) : null}

      {sel ? <QualityChart metric={sel} /> : null}
      <HistorySection key={selectedCode ?? "none"} id={id} history={history} current={d} code={selectedCode} />

      {isTherapist ? (
        <section className="flex flex-col gap-3 rounded-lg border border-line p-4" aria-label="치료사 검토" data-testid="posture-review">
          <h3 className="text-[15px] font-semibold text-ink">치료사 검토</h3>
          <p className="text-[12.5px] text-ink-3">검토는 측정 품질·촬영 조건 확인 기록이며 임상적 유효성 인증이 아닙니다. 알고리즘 결과 값은 바뀌지 않습니다.</p>
          {d.reviews.length ? (
            <ul className="text-[12.5px] text-ink-2">
              {d.reviews.map((r) => (
                <li key={r.id}>
                  {formatDateTime(r.createdAt)} · {r.reviewerName ?? "치료사"} · {REVIEW_LABEL[r.decision]}
                  {r.note ? ` — ${r.note}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          <Textarea aria-label="검토 메모" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="촬영 조건·품질 확인 메모(선택)" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => review.mutate("REVIEWED")} disabled={review.isPending} data-testid="review-approve">
              검토 완료
            </Button>
            <Button size="sm" variant="secondary" onClick={() => review.mutate("REJECTED")} disabled={review.isPending}>
              검토 제외
            </Button>
            <Button size="sm" variant="secondary" onClick={() => publish.mutate()} disabled={publish.isPending || d.publication === "PUBLISHED" || d.reviewStatus !== "REVIEWED"} data-testid="publish">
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

/** 그래프 1: 프레임별 실제 측정값(측정 불가 프레임은 선을 끊음 — 보간하지 않음). 분석 구간 밖은 회색 점선 */
function FrameChart({ detail, metric }: { detail: PostureResultDetail; metric: PostureMetricResult }) {
  const s = detail.analysis.frameSeries;
  const toDisp = (v: number | null) => (v === null ? null : metric.unit === "deg" ? Math.round(v * 100) / 100 : Math.round(v * 10000) / 100);
  const rows = s.relativeTimeMs.map((t, i) => {
    const v = toDisp(s.values[metric.code]?.[i] ?? null);
    return { t: Math.round(t / 100) / 10, inWindow: s.inAnalysisWindow[i] ? v : null, outside: s.inAnalysisWindow[i] ? null : v };
  });
  const unit = metric.unit === "deg" ? "°" : "%";
  return (
    <ChartFrame
      title={`프레임별 ${metricName(metric.code)}`}
      description={`세로축 ${unitLabel(metric.unit)} · 영상 기준 측정값`}
      source="저장된 좌표로 서버에서 계산(SERVER_GEOMETRY)"
      period={`기록 ${((detail.analysis.quality.recordingDurationMs ?? 0) / 1000).toFixed(1)}초`}
      legend={[
        { label: "분석 구간(대표값 계산에 사용)", color: SERIES[0] },
        { label: "준비 구간·분석 구간 밖", color: CONTEXT, dashed: true },
      ]}
      empty={rows.every((r) => r.inWindow === null && r.outside === null)}
      emptyText="측정된 프레임이 없습니다"
      table={{ caption: "프레임별 측정값", columns: ["시간(초)", `값(${unit})`, "분석 구간"], rows: rows.map((r, i) => [r.t, r.inWindow ?? r.outside ?? "측정 불가", s.inAnalysisWindow[i] ? "예" : "아니오"]) }}
    >
      <LineChart
        data={rows}
        xKey="t"
        series={[
          { key: "inWindow", label: "분석 구간", color: SERIES[0] },
          { key: "outside", label: "구간 밖", color: CONTEXT, dashed: true },
        ]}
        xLabel="경과 시간 (초)"
        yLabel={metric.unit === "deg" ? "각도 (°)" : "기준 길이 대비 (%)"}
        yUnit={unit}
        references={metric.value !== null ? [{ y: toDisp(metric.value)!, label: "세션 중앙값" }] : []}
        xTickFormatter={(v) => `${v}s`}
        tooltipLabelFormatter={(v) => `${v}초`}
      />
    </ChartFrame>
  );
}

/** 그래프 3: 분석 구간 프레임의 유효·측정 불가 사유별 개수 */
function QualityChart({ metric }: { metric: PostureMetricResult }) {
  const rows = [{ k: "유효", n: metric.validSamples }, ...Object.entries(metric.invalidReasons).map(([k, n]) => ({ k: flagLabel(k), n }))];
  return (
    <ChartFrame
      title={`${metricName(metric.code)} 측정 품질`}
      description="분석 구간 프레임 수(유효·측정 불가 사유별)"
      source="서버 품질 검증(기술적 기준 — 의료 판정 아님)"
      period="분석 구간"
      height={200}
      table={{ caption: "측정 품질", columns: ["구분", "프레임 수"], rows: rows.map((r) => [r.k, r.n]) }}
    >
      <BarChart data={rows} categoryKey="k" series={[{ key: "n", label: "프레임", color: SERIES[0] }]} xLabel="구분" yLabel="프레임" yUnit="개" />
    </ChartFrame>
  );
}

/** 그래프 2 + 비교 표: 같은 촬영 방향 결과의 대표값 이력과 직전 결과와의 차이(비교 조건·사유 표시) */
function HistorySection({ id, history, current, code }: { id: string; history: PostureResultSummary[]; current: PostureResultDetail; code: string | null }) {
  const { orgId } = useOrg();
  const sameView = useMemo(() => history.filter((h) => h.captureView === current.captureView).slice().reverse(), [history, current.captureView]);
  const hasPrev = hasEarlier(history, current);
  const cmp = useQuery({ queryKey: postureKeys.compare(orgId, id), queryFn: () => postureApi.compare(id), enabled: hasPrev, retry: false });
  const [chartCode, setChartCode] = useState(code);
  const unit = current.analysis.metrics.find((m) => m.code === chartCode)?.unit ?? "deg";
  const rows = sameView.map((h) => {
    const m = h.metrics.find((x) => x.code === chartCode);
    const v = m?.value ?? null;
    return { date: formatDateTime(h.createdAt), value: v === null ? null : unit === "deg" ? Math.round(v * 100) / 100 : Math.round(v * 10000) / 100, quality: m ? METRIC_STATUS_LABEL[m.qualityStatus] : "—" };
  });
  return (
    <section className="flex flex-col gap-3" aria-label="측정 이력" data-testid="posture-history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">측정 이력(같은 촬영 방향)</h3>
        <Select aria-label="이력 항목" value={chartCode ?? ""} onChange={(e) => setChartCode(e.target.value)} options={current.analysis.metrics.map((m) => ({ value: m.code, label: metricName(m.code) }))} />
      </div>
      {rows.length > 1 ? (
        <ChartFrame
          title={`${metricName(chartCode ?? "")} 대표값 이력`}
          description={`세로축 ${unitLabel(unit)} · 측정 불가 결과는 비워 둠`}
          source="RE:MOVE 자세 측정 결과"
          period={`${rows[0]!.date} ~ ${rows.at(-1)!.date}`}
          height={220}
          table={{ caption: "대표값 이력", columns: ["분석 시각", "대표값", "품질"], rows: rows.map((r) => [r.date, r.value ?? "측정 불가", r.quality]) }}
        >
          <LineChart data={rows} xKey="date" series={[{ key: "value", label: "대표값", color: SERIES[0] }]} xLabel="분석 시각" yLabel={unit === "deg" ? "각도 (°)" : "기준 길이 대비 (%)"} yUnit={unit === "deg" ? "°" : "%"} dots />
        </ChartFrame>
      ) : (
        <p className="text-sm text-ink-3">비교할 이전 결과가 없습니다.</p>
      )}
      {cmp.data ? (
        <div className="flex flex-col gap-2" data-testid="posture-comparison">
          <p className="text-[13px]">
            직전 결과와 비교: <Badge tone={cmp.data.status === "COMPARABLE" ? "success" : cmp.data.status === "COMPARISON_LIMITED" ? "warning" : "neutral"}>{COMPARISON_LABEL[cmp.data.status]}</Badge>{" "}
            <span className="text-ink-3">{cmp.data.reasons.map(comparisonReason).join(", ")}</span>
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
                  <td className="py-1.5 pr-3">{metricName(m.code)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{formatMetric(m.previousValue, m.unit)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{formatMetric(m.currentValue, m.unit)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{m.delta === null ? "—" : m.unit === "deg" ? `${m.delta >= 0 ? "+" : ""}${m.delta.toFixed(1)}°` : `${m.delta >= 0 ? "+" : ""}${(m.delta * 100).toFixed(1)}%p`}</td>
                  <td className="py-1.5 pr-3">{COMPARISON_LABEL[m.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[12px] text-ink-3">{cmp.data.note}</p>
        </div>
      ) : null}
    </section>
  );
}

const REASON: Record<string, string> = {
  DIFFERENT_CAPTURE_VIEW: "촬영 방향 다름",
  DIFFERENT_CAPTURE_PROTOCOL: "촬영 프로토콜 버전 다름",
  DIFFERENT_COORDINATE_SCHEMA: "좌표 스키마 다름",
  INCOMPATIBLE_ALGORITHM_VERSION: "알고리즘 주 버전 다름",
  DIFFERENT_ALGORITHM_VERSION: "알고리즘 세부 버전 다름",
  DIFFERENT_POSE_MODEL: "Pose 모델 다름",
  DIFFERENT_FACING_DIRECTION: "바라보는 방향 다름",
  INSUFFICIENT_SESSION_QUALITY: "데이터가 충분하지 않은 결과 포함",
  REJECTED_BY_REVIEW: "검토 제외 결과 포함",
  CAMERA_POSITION_UNVERIFIED: "카메라 위치·높이·거리 동일 여부 미확인",
};
const comparisonReason = (r: string) => REASON[r] ?? r;
