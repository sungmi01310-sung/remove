import { Download } from "lucide-react";
import { ModelVersionInfo } from "@/components/ai/model-version-info";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LazyBarChart, LazyComparisonChart, LazyLineChart, LazyTimeSeriesChart } from "@/components/charts/lazy";
import { SERIES } from "@/components/charts/palette";
import { Button } from "@/components/ui/button";
import { Disclaimer, DemoNotice } from "@/components/ui/demo-notice";
import { PendingBadge } from "@/components/ui/integration-pending";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import type { GaitAnalysisDetail, MotionSessionDetail, ReportDetail } from "@/types/domain";
import { formatDate, formatDateTime, formatDelta, formatMetric, formatPercent } from "@/utils/format";

const typeLabel: Record<ReportDetail["reportType"], string> = { ASSESSMENT: "측정 리포트", MOTION_PROGRESS: "운동 수행 리포트", GAIT: "보행 리포트", CONSULTATION: "상담 리포트", COMPREHENSIVE: "종합 리포트" };

/**
 * 분석 리포트. 측정값의 '변화'만 보여 주며 의학적 개선 여부·치료 성공률을 산출하지 않는다.
 * PDF 생성은 STEP 19.
 */
export function ReportView({ report, sessions, gait }: { report: ReportDetail; sessions: MotionSessionDetail[]; gait: GaitAnalysisDetail[] }) {
  const period = `${formatDate(report.periodStart)} ~ ${formatDate(report.periodEnd)}`;
  const latest = sessions.find((s) => s.status === "COMPLETED");
  const totalReps = report.weeklySessions.reduce((a, w) => a + w.repetitions, 0);
  const totalDone = report.weeklySessions.reduce((a, w) => a + w.completed, 0);
  const totalPlanned = report.weeklySessions.reduce((a, w) => a + w.planned, 0);

  return (
    <article className="flex flex-col gap-6">
      <header className="rounded-lg border border-line bg-surface">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line p-6">
          <div>
            <p className="text-[13px] font-semibold text-primary">{typeLabel[report.reportType]}</p>
            <h2 className="mt-1 text-2xl font-bold text-navy">{report.title}</h2>
            <p className="mt-1 text-[15px] text-ink-2">{report.summary}</p>
          </div>
          <StatusBadge kind="report" status={report.status} />
        </div>
        <dl className="grid gap-x-6 gap-y-3 p-6 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-ink-2">대상 환자</dt><dd className="mt-0.5 font-semibold text-ink"><span className="font-mono">{report.patientCode}</span> · {report.patientName}</dd></div>
          <div><dt className="text-ink-2">측정 기간</dt><dd className="tabular mt-0.5 font-semibold text-ink">{period}</dd></div>
          <div><dt className="text-ink-2">작성 시각</dt><dd className="tabular mt-0.5 text-ink">{formatDateTime(report.createdAt)}</dd></div>
          <div><dt className="text-ink-2">검토 상태</dt><dd className="mt-0.5 text-ink">{report.approvedAt ? `치료사 승인 · ${formatDate(report.approvedAt)}` : "치료사 검토 전 — 확정된 리포트가 아닙니다"}</dd></div>
        </dl>
        <div className="border-t border-line p-6">
          <h3 className="text-[14px] font-bold text-navy">데이터 수집 조건</h3>
          <ul className="mt-2 grid gap-1 text-sm text-ink sm:grid-cols-2">{report.conditions.map((c) => <li key={c}>· {c}</li>)}</ul>
        </div>
      </header>

      <DemoNotice>리포트의 모든 수치는 가상의 시연 데이터입니다. 측정값의 변화만 표시하며, 그 변화가 의학적으로 좋아졌는지는 판단하지 않습니다.</DemoNotice>

      {report.postureComparison.length ? (
        <Panel title="이전 및 최근 측정 비교" description="자세 측정(정면) 두 회차의 관절 각도 비교">
          <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
            <ChartFrame
              title="좌우 관절 각도 — 이전 vs 최근"
              description="가로축: 관절 각도(°) · 0°부터 같은 축 스케일 · 세부 차이는 오른쪽 표 참고"
              source={report.origin.source}
              period={period}
              legend={[{ label: "이전", color: "#9FB0C6" }, { label: "최근", color: SERIES[0] }]}
              height={280}
              table={{ caption: "관절 각도 이전·최근", columns: ["지표", "이전(°)", "최근(°)", "차이"], rows: report.postureComparison.filter((r) => r.label.includes("팔꿈치") || r.label.includes("무릎")).map((r) => [r.label, r.before ?? "—", r.after ?? "—", formatDelta(r.after != null && r.before != null ? r.after - r.before : null, r.unit)]) }}
            >
              <LazyComparisonChart rows={report.postureComparison.filter((r) => r.label.includes("팔꿈치") || r.label.includes("무릎"))} beforeLabel="이전" afterLabel="최근" unit="°" valueLabel="관절 각도" domain={[0, 180]} />
            </ChartFrame>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="pb-2 text-left text-[14px] font-bold text-navy">기간별 측정 변화</caption>
                <thead className="text-[12.5px] text-ink-2"><tr className="border-b border-line"><th scope="col" className="py-2 font-semibold">지표</th><th scope="col" className="py-2 text-right font-semibold">이전</th><th scope="col" className="py-2 text-right font-semibold">최근</th><th scope="col" className="py-2 text-right font-semibold">차이</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {report.postureComparison.map((r) => (
                    <tr key={r.metricCode}>
                      <th scope="row" className="py-2 font-medium text-ink">{r.label}</th>
                      <td className="tabular py-2 text-right text-ink-2">{formatMetric(r.before, r.unit)}</td>
                      <td className="tabular py-2 text-right font-semibold text-navy">{formatMetric(r.after, r.unit)}</td>
                      <td className="tabular py-2 text-right text-ink">{formatDelta(r.after != null && r.before != null ? r.after - r.before : null, r.unit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[12.5px] text-ink-2">차이는 부호 있는 수치로만 표시합니다(개선·악화 판정 없음).</p>
            </div>
          </div>
        </Panel>
      ) : null}

      {report.weeklySessions.length ? (
        <Panel title="운동 수행 기록" description={`기간 내 완료 ${totalDone}회 / 계획 ${totalPlanned}회 · 측정된 반복 합계 ${totalReps}회`}>
          <div className="grid gap-6 lg:grid-cols-2">
            <ChartFrame
              title="주별 세션 수 (계획 대비 완료)"
              description="세로축: 세션 수(회)"
              source={report.origin.source}
              period={period}
              legend={[{ label: "완료", color: SERIES[0] }, { label: "계획", color: SERIES[1] }]}
              table={{ caption: "주별 세션", columns: ["주", "완료", "계획"], rows: report.weeklySessions.map((w) => [w.week, w.completed, w.planned]) }}
            >
              <LazyBarChart data={report.weeklySessions} categoryKey="week" series={[{ key: "completed", label: "완료", color: SERIES[0] }, { key: "planned", label: "계획", color: SERIES[1] }]} xLabel="주" yLabel="세션 (회)" yUnit="회" />
            </ChartFrame>
            <ChartFrame
              title="주별 측정 반복 횟수"
              description="세로축: 반복 횟수 합계(회) · 품질 미달 세션 제외"
              source={report.origin.source}
              period={period}
              table={{ caption: "주별 반복 횟수", columns: ["주", "반복(회)"], rows: report.weeklySessions.map((w) => [w.week, w.repetitions]) }}
            >
              <LazyBarChart data={report.weeklySessions} categoryKey="week" series={[{ key: "repetitions", label: "반복 횟수", color: SERIES[0] }]} xLabel="주" yLabel="반복 (회)" yUnit="회" />
            </ChartFrame>
            <ChartFrame
              title="데이터 품질 (주별 평균 유효 프레임 비율)"
              description="세로축: 유효 프레임 비율(%) · 점선: 집계 기준 60%"
              source={report.origin.source}
              period={period}
              table={{ caption: "주별 유효 프레임 비율", columns: ["주", "유효 프레임"], rows: report.qualityByWeek.map((q) => [q.week, formatPercent(q.validFrameRatio)]) }}
            >
              <LazyLineChart data={report.qualityByWeek.map((q) => ({ week: q.week, ratio: Math.round(q.validFrameRatio * 100) }))} xKey="week" series={[{ key: "ratio", label: "유효 프레임 비율", color: SERIES[0] }]} xLabel="주" yLabel="유효 프레임 (%)" yUnit="%" yDomain={[0, 100]} references={[{ y: 60, label: "기준 60%" }]} dots />
            </ChartFrame>
            {latest ? (
              <ChartFrame
                title={`관절 각도 시계열 — ${latest.exerciseName}`}
                description={`가장 최근 완료 세션 · ${latest.trackedJointLabel} · x: 초, y: °`}
                source={latest.origin.source}
                period={latest.startedAt ? formatDateTime(latest.startedAt) : "—"}
                table={{ caption: "최근 세션 각도 (1초 간격)", columns: ["초", "각도(°)"], rows: latest.angleSeries.filter((s) => s.tMs % 1000 === 0).map((s) => [s.tMs / 1000, s.angle ?? "인식 안 됨"]) }}
              >
                <LazyTimeSeriesChart samples={latest.angleSeries} label={latest.trackedJointLabel} targetAngle={latest.analysisConfigSnapshot.targetAngle} />
              </ChartFrame>
            ) : null}
          </div>
        </Panel>
      ) : null}

      {gait.length ? (
        <Panel title="보행 분석 기록">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">보행 측정 회차별 결과</caption>
            <thead className="text-[12.5px] text-ink-2"><tr className="border-b border-line"><th scope="col" className="py-2">촬영일</th><th scope="col" className="py-2 text-right">걸음 수</th><th scope="col" className="py-2 text-right">분당 걸음</th><th scope="col" className="py-2 text-right">좌/우 주기(ms)</th><th scope="col" className="py-2 text-right">유효 프레임</th></tr></thead>
            <tbody className="divide-y divide-line">
              {gait.map((g) => (
                <tr key={g.assessmentId}>
                  <td className="tabular py-2">{formatDate(g.capturedAt)}</td>
                  <td className="tabular py-2 text-right">{g.result.assessedStepCount ?? "—"}</td>
                  <td className="tabular py-2 text-right">{g.result.cadenceEstimate ?? "—"}</td>
                  <td className="tabular py-2 text-right">{g.result.leftCycleDurationMs} / {g.result.rightCycleDurationMs}</td>
                  <td className="tabular py-2 text-right">{formatPercent(g.validFrameRatio)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="상담 기록 요약" description="치료사가 승인한 상담 기록 기준">
          <p className="text-[15px] leading-relaxed text-ink">{report.consultationSummary ?? "기간 내 승인된 상담 기록이 없습니다."}</p>
        </Panel>
        <Panel title="치료사 피드백">
          <p className="text-[15px] leading-relaxed text-ink">{report.therapistFeedback ?? "아직 작성된 피드백이 없습니다."}</p>
        </Panel>
        <Panel title="AI 모델 · 분석 알고리즘 버전">
          <ModelVersionInfo entries={report.modelVersions} />
        </Panel>
        <Panel title="PDF 다운로드" action={<PendingBadge step="STEP 19" />}>
          <p className="text-sm leading-relaxed text-ink-2">치료사 승인 후 PDF로 내려받을 수 있도록 설계되어 있습니다. PDF 생성 기능은 아직 연결되지 않았습니다.</p>
          <Button className="mt-4" variant="secondary" disabled leadingIcon={<Download aria-hidden className="size-4" />} aria-describedby="pdf-reason">
            PDF 다운로드
          </Button>
          <p id="pdf-reason" className="mt-2 text-[12.5px] text-ink-3">비활성: PDF 생성 미연동(STEP 19){report.status !== "APPROVED" ? " · 치료사 승인 전" : ""}</p>
        </Panel>
      </div>
      <Disclaimer />
    </article>
  );
}
