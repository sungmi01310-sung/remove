"use client";

import { Pause, Play, SkipBack, SkipForward, Upload } from "lucide-react";
import { useId, useState } from "react";
import { AIProcessingTimeline } from "@/components/ai/ai-processing-timeline";
import { CameraViewport, StageChip } from "@/components/ai/camera-viewport";
import { MeasurementQuality } from "@/components/ai/measurement-quality";
import { PoseCanvas } from "@/components/ai/pose-canvas";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LazyBarChart, LazyComparisonChart, LazyLineChart } from "@/components/charts/lazy";
import { SERIES } from "@/components/charts/palette";
import { Button } from "@/components/ui/button";
import { Disclaimer, DemoNotice } from "@/components/ui/demo-notice";
import { PendingBadge } from "@/components/ui/integration-pending";
import { Metric } from "@/components/ui/metric";
import { useDemoPlayback } from "@/hooks/use-demo-playback";
import { walkingSide } from "@/lib/pose";
import type { GaitAnalysisDetail } from "@/types/domain";
import { formatDate, formatDuration } from "@/utils/format";

/** 보행 분석 작업 공간. 실제 영상 분석 API는 STEP 12 — 여기서는 결과 구조와 시각화 인터랙션을 시연한다. */
export function GaitWorkspace({ current, previous }: { current: GaitAnalysisDetail; previous?: GaitAnalysisDetail }) {
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const fileId = useId();
  const rangeId = useId();
  const pb = useDemoPlayback(current.durationMs, { tickMs: 66 });
  const r = current.result;
  const avgCycle = r.averageCycleDurationMs ?? 1200;
  const phase = (pb.positionMs % avgCycle) / avgCycle;
  const frame = Math.round((pb.positionMs / 1000) * current.frameRate);
  const totalFrames = Math.round((current.durationMs / 1000) * current.frameRate);
  const stepsSoFar = current.stepEvents.filter((e) => e.tMs <= pb.positionMs).length;
  const kneeNow = current.kneeSeries.reduce((acc, s) => (s.tMs <= pb.positionMs ? s : acc), current.kneeSeries[0]!);
  const period = `${formatDate(current.capturedAt)} 촬영 · ${(current.durationMs / 1000).toFixed(0)}초 · ${current.frameRate}fps`;

  const lineData = current.kneeSeries.map((s) => ({ t: Math.round(s.tMs / 100) / 10, left: s.left, right: s.right }));
  const cycleData = [
    { side: "왼쪽", current: r.leftCycleDurationMs, previous: previous?.result.leftCycleDurationMs ?? null },
    { side: "오른쪽", current: r.rightCycleDurationMs, previous: previous?.result.rightCycleDurationMs ?? null },
  ];
  const compareRows = previous
    ? [
        { label: "왼쪽 주기", before: previous.result.leftCycleDurationMs, after: r.leftCycleDurationMs },
        { label: "오른쪽 주기", before: previous.result.rightCycleDurationMs, after: r.rightCycleDurationMs },
        { label: "평균 주기", before: previous.result.averageCycleDurationMs, after: r.averageCycleDurationMs },
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-labelledby="gait-stage" className="flex min-w-0 flex-col gap-3">
          <h2 id="gait-stage" className="sr-only">영상 분석 미리보기</h2>
          <CameraViewport
            label={`보행 영상 분석 미리보기. 프레임 ${frame} / ${totalFrames}`}
            topLeft={
              <>
                <StageChip>측면 · {current.frameRate}fps</StageChip>
                <StageChip tone="demo">시연용 가상 보행 · 영상 없음</StageChip>
              </>
            }
            topRight={<StageChip><span className="tabular">걸음 {stepsSoFar}</span></StageChip>}
            bottom={
              <p className="tabular rounded-md bg-[#12243B]/85 px-3 py-2 text-[13px] text-[#dbe5f2]">
                왼쪽 무릎 {kneeNow.left == null ? "인식 안 됨" : `${kneeNow.left.toFixed(0)}°`} · 오른쪽 무릎 {kneeNow.right == null ? "인식 안 됨" : `${kneeNow.right.toFixed(0)}°`}
              </p>
            }
          >
            <PoseCanvas landmarks={walkingSide(phase)} highlight={[23, 25, 27, 24, 26, 28]} demoLabel="DEMO SKELETON — 실제 인식 결과 아님" />
          </CameraViewport>

          {/* 재생 컨트롤 + 프레임 타임라인 */}
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" aria-label="이전 걸음으로" onClick={() => pb.seek([...current.stepEvents].reverse().find((e) => e.tMs < pb.positionMs - 50)?.tMs ?? 0)}>
                <SkipBack aria-hidden className="size-4" />
              </Button>
              <Button size="sm" onClick={() => (pb.playing ? pb.pause() : (pb.positionMs >= current.durationMs && pb.seek(0), pb.play()))} leadingIcon={pb.playing ? <Pause aria-hidden className="size-4" /> : <Play aria-hidden className="size-4" />}>
                {pb.playing ? "일시 정지" : "재생"}
              </Button>
              <Button size="sm" variant="ghost" aria-label="다음 걸음으로" onClick={() => pb.seek(current.stepEvents.find((e) => e.tMs > pb.positionMs + 50)?.tMs ?? current.durationMs)}>
                <SkipForward aria-hidden className="size-4" />
              </Button>
              <span className="tabular ml-auto text-[13px] text-ink-2">
                프레임 {frame} / {totalFrames} · {formatDuration(pb.positionMs)}
              </span>
            </div>
            <div className="relative px-1 pt-4">
              <div aria-hidden className="absolute inset-x-1 top-0 h-3">
                {current.stepEvents.map((e) => (
                  <span key={`${e.side}-${e.tMs}`} title={`${e.side === "LEFT" ? "왼발" : "오른발"} 접지`} className="absolute top-0 h-3 w-0.5" style={{ left: `${(e.tMs / current.durationMs) * 100}%`, background: e.side === "LEFT" ? SERIES[0] : SERIES[1] }} />
                ))}
              </div>
              <label htmlFor={rangeId} className="sr-only">프레임 타임라인</label>
              <input id={rangeId} type="range" min={0} max={current.durationMs} step={1000 / current.frameRate} value={pb.positionMs} onChange={(e) => pb.seek(Number(e.target.value))} className="w-full accent-primary" aria-valuetext={`프레임 ${frame}, ${formatDuration(pb.positionMs)}`} />
            </div>
            <p className="text-[12px] text-ink-2">
              타임라인 표시: <span style={{ color: SERIES[0] }}>▮</span> 왼발 접지 · <span style={{ color: SERIES[1] }}>▮</span> 오른발 접지 (추정, 시연)
            </p>
          </div>
        </section>

        <aside aria-label="보행 측정 결과" className="flex flex-col gap-4">
          <div className="rounded-lg border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-navy">영상 업로드</h2>
              <PendingBadge step="STEP 12" />
            </div>
            <label htmlFor={fileId} className="mt-3 flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-line-strong bg-canvas px-3 text-center text-sm text-ink-2 hover:border-primary">
              <Upload aria-hidden className="size-5" />
              {file ? <span className="font-semibold text-ink">{file.name} ({(file.size / 1024 / 1024).toFixed(1)}MB)</span> : <span>측면 보행 영상 선택 (mp4 · mov, 최대 30초)</span>}
              <input id={fileId} type="file" accept="video/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; setFile(f ? { name: f.name, size: f.size } : null); }} />
            </label>
            {file ? <p className="mt-2 text-[12.5px] text-ink-2" role="status">선택만 되었고 업로드·분석 요청은 보내지 않았습니다. 아래 결과는 기존 시연 데이터입니다.</p> : null}
            <AIProcessingTimeline
              className="mt-4"
              label="보행 분석 처리 단계"
              steps={[
                { id: "upload", label: "영상 업로드 (Presigned URL)", status: "skipped" },
                { id: "pose", label: "프레임별 관절 추출", status: "skipped" },
                { id: "cycle", label: "걸음 이벤트 · 주기 계산", status: "skipped" },
                { id: "delete", label: "원본 영상 삭제", status: "skipped", detail: "분석 직후 원본을 삭제하도록 설계됨" },
              ]}
            />
          </div>
          <div className="rounded-lg border border-line bg-surface p-5">
            <h2 className="text-[15px] font-bold text-navy">측정 결과 <span className="ml-1 text-[12.5px] font-medium text-ink-2">{formatDate(current.capturedAt)}</span></h2>
            <dl className="mt-4 grid grid-cols-2 gap-4">
              <Metric label="걸음 수 추정" value={r.assessedStepCount} unit="count" digits={0} delta={previous ? (r.assessedStepCount ?? 0) - (previous.result.assessedStepCount ?? 0) : undefined} />
              <Metric label="분당 걸음 추정" value={r.cadenceEstimate} unit="steps_per_min" delta={previous && r.cadenceEstimate != null && previous.result.cadenceEstimate != null ? r.cadenceEstimate - previous.result.cadenceEstimate : undefined} />
              <Metric label="평균 보행 주기" value={r.averageCycleDurationMs} unit="ms" digits={0} />
              <Metric label="좌우 주기 차이율" value={r.temporalAsymmetry} unit="ratio" hint="|왼쪽−오른쪽| ÷ 평균" />
            </dl>
            <MeasurementQuality className="mt-4" validFrameRatio={current.validFrameRatio} qualityScore={r.qualityScore} compact />
          </div>
        </aside>
      </div>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-line bg-surface p-5 lg:col-span-2">
          <ChartFrame
            title="좌·우 무릎 굴곡 각도"
            description="x축: 영상 경과 시간(초) · y축: 무릎 굴곡 각도(°, 0=완전히 편 상태) · 측면 2D 추정"
            source={current.origin.source}
            period={period}
            legend={[{ label: "왼쪽 무릎", color: SERIES[0] }, { label: "오른쪽 무릎", color: SERIES[1], dashed: true }]}
            height={260}
            table={{ caption: "무릎 각도 시계열 (0.5초 간격)", columns: ["시간(초)", "왼쪽(°)", "오른쪽(°)"], rows: lineData.filter((_, i) => i % 7 === 0).map((d) => [d.t, d.left ?? "인식 안 됨", d.right ?? "인식 안 됨"]) }}
          >
            <LazyLineChart
              data={lineData}
              xKey="t"
              series={[{ key: "left", label: "왼쪽 무릎", color: SERIES[0] }, { key: "right", label: "오른쪽 무릎", color: SERIES[1], dashed: true }]}
              xLabel="경과 시간 (초)"
              yLabel="굴곡 각도 (°)"
              yUnit="°"
              yDomain={[0, 80]}
              references={[{ x: Math.round(pb.positionMs / 100) / 10, label: "현재" }]}
              xTickFormatter={(v) => `${v}s`}
              tooltipLabelFormatter={(v) => `${v}초`}
            />
          </ChartFrame>
        </div>
        <div className="rounded-lg border border-line bg-surface p-5">
          <ChartFrame
            title="좌우 보행 주기 비교"
            description="막대: 한 주기(같은 발 접지 → 다음 접지) 평균 시간(ms)"
            source={current.origin.source}
            period={previous ? `${formatDate(previous.capturedAt)} · ${formatDate(current.capturedAt)}` : period}
            legend={[{ label: "최근", color: SERIES[0] }, ...(previous ? [{ label: "이전", color: SERIES[1] }] : [])]}
            table={{ caption: "좌우 보행 주기", columns: ["쪽", "최근(ms)", "이전(ms)"], rows: cycleData.map((d) => [d.side, d.current ?? "—", d.previous ?? "—"]) }}
          >
            <LazyBarChart data={cycleData} categoryKey="side" series={[{ key: "current", label: "최근", color: SERIES[0] }, ...(previous ? [{ key: "previous", label: "이전", color: SERIES[1] }] : [])]} xLabel="쪽" yLabel="주기 (ms)" yUnit="ms" />
          </ChartFrame>
        </div>
        <div className="rounded-lg border border-line bg-surface p-5">
          <ChartFrame
            title="이전 측정 세션과 비교"
            description="회색: 이전 측정, 파랑: 최근 측정 · 같은 축(ms) · 변화의 의학적 의미는 판정하지 않습니다"
            source={current.origin.source}
            period={previous ? `${formatDate(previous.capturedAt)} → ${formatDate(current.capturedAt)}` : "이전 측정 없음"}
            legend={[{ label: "이전", color: "#9FB0C6" }, { label: "최근", color: SERIES[0] }]}
            empty={!previous}
            emptyText="비교할 이전 측정이 없습니다"
            table={{ caption: "보행 주기 이전·최근 비교", columns: ["지표", "이전(ms)", "최근(ms)"], rows: compareRows.map((c) => [c.label, c.before ?? "—", c.after ?? "—"]) }}
          >
            <LazyComparisonChart rows={compareRows} beforeLabel="이전" afterLabel="최근" unit="ms" valueLabel="주기" />
          </ChartFrame>
        </div>
      </section>

      <section aria-labelledby="gait-conditions" className="grid gap-6 rounded-lg border border-line bg-surface p-5 md:grid-cols-2">
        <div>
          <h2 id="gait-conditions" className="text-[15px] font-bold text-navy">분석 조건</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm text-ink">{current.conditions.map((c) => <li key={c}>· {c}</li>)}</ul>
        </div>
        <div>
          <h2 className="text-[15px] font-bold text-navy">결과의 한계</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm text-ink">{r.limitations.map((c) => <li key={c}>· {c}</li>)}</ul>
          <p className="mt-2 text-[12px] text-ink-3">알고리즘 {r.algorithmVersion}</p>
        </div>
      </section>
      <DemoNotice>보행 장애나 질환 여부를 판정하지 않습니다. 화면의 보행 데이터는 가상의 시연 데이터입니다.</DemoNotice>
      <Disclaimer />
    </div>
  );
}
