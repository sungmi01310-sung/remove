"use client";

import { CircleStop, Pause, Play, RotateCcw, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { AnalysisStatus, type StatusTone } from "@/components/ai/analysis-status";
import { CameraViewport, StageChip } from "@/components/ai/camera-viewport";
import { MeasurementQuality } from "@/components/ai/measurement-quality";
import { MotionCounter } from "@/components/ai/motion-counter";
import { PoseCanvas } from "@/components/ai/pose-canvas";
import { FigureIllustration } from "@/components/brand/figure-illustration";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LazyTimeSeriesChart } from "@/components/charts/lazy";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Disclaimer } from "@/components/ui/demo-notice";
import { useDemoPlayback } from "@/hooks/use-demo-playback";
import { armCurl, seatedKneeExtension, shoulderAbduction } from "@/lib/pose";
import { syntheticAngleSeries } from "@/mocks/motion-sessions";
import type { ExerciseTemplateRecord, RehabPlanRecord } from "@/types/domain";
import { formatDuration } from "@/utils/format";
import { angleAt, countRepetitions, toServerStatus, validRatioUntil, type LiveMotionViewModel, type MotionUiStatus } from "./view-model";

type PlanItem = RehabPlanRecord["items"][number];

const STATUS_META: Record<MotionUiStatus, { tone: StatusTone; label: string; description: string }> = {
  CREATED: { tone: "ready", label: "세션 준비", description: "카메라 앞에 서서 시작을 누르세요. (시연: 가상 시계열 재생)" },
  IN_PROGRESS: { tone: "busy", label: "측정 중", description: "관절 각도에 따라 횟수를 세고 있습니다." },
  PAUSED: { tone: "warning", label: "일시 정지", description: "화면 상태만 일시 정지입니다. 서버 세션은 진행 중(IN_PROGRESS)으로 유지됩니다." },
  COMPLETED: { tone: "success", label: "세션 완료", description: "결과 요약을 확인하세요. (시연: 저장되지 않음)" },
  FAILED: { tone: "error", label: "세션 실패", description: "유효 프레임이 기준(60%)보다 적어 횟수를 확정하지 않았습니다." },
  CANCELLED: { tone: "idle", label: "세션 취소", description: "취소된 세션은 수행 기록에 포함되지 않습니다." },
};

function poseFor(t: ExerciseTemplateRecord, angle: number | null) {
  const a = angle ?? t.analysisConfig.startAngle ?? 160;
  if (t.illustration === "knee-extension") return seatedKneeExtension(a);
  if (t.illustration === "shoulder-abduction") return shoulderAbduction(a);
  return armCurl(a);
}

export function MotionWorkspace({ plan, item, template }: { plan: RehabPlanRecord; item: PlanItem; template: ExerciseTemplateRecord }) {
  const cfg = template.analysisConfig;
  const start = cfg.startAngle ?? 160;
  const target = cfg.targetAngle ?? 60;
  const reps = item.targetRepetitions ?? 10;
  const [scenario, setScenario] = useState<"normal" | "dropout">("normal");
  const [status, setStatus] = useState<MotionUiStatus>("CREATED");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [set, setSet] = useState(1);

  const samples = useMemo(
    () => syntheticAngleSeries({ seed: scenario === "normal" ? 41 : 42, reps, start, target, repMs: 2200, restMs: 500, dropout: scenario === "dropout" ? [2500, 15000] : undefined }),
    [scenario, reps, start, target],
  );
  const duration = samples.at(-1)!.tMs;
  const pb = useDemoPlayback(duration, {
    speed: 1,
    onEnd: () => {
      const valid = samples.filter((s) => s.angle != null).length / samples.length;
      setStatus(valid < 0.6 ? "FAILED" : "COMPLETED");
    },
  });

  const vm: LiveMotionViewModel = {
    status,
    serverStatus: toServerStatus(status),
    elapsedMs: pb.positionMs,
    repetitions: countRepetitions(samples, pb.positionMs, { startAngle: start, targetAngle: target, hysteresis: cfg.hysteresis ?? 10 }),
    targetRepetitions: reps,
    currentSet: set,
    targetSets: item.targetSets,
    currentAngle: status === "CREATED" ? null : angleAt(samples, pb.positionMs),
    targetAngle: target,
    startAngle: start,
    validFrameRatio: validRatioUntil(samples, pb.positionMs),
    connection: "DEMO",
  };
  const meta = STATUS_META[status];
  const running = status === "IN_PROGRESS";
  const ended = status === "COMPLETED" || status === "FAILED" || status === "CANCELLED";
  const lost = running && vm.currentAngle == null;

  const reset = () => {
    pb.reset();
    setStatus("CREATED");
  };

  return (
    <div className="flex flex-col gap-6">
      {/* 상단: 운동 계획 정보 */}
      <section aria-labelledby="exercise-title" className="grid gap-5 rounded-lg border border-line bg-surface p-5 md:grid-cols-[160px_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-md">
          <FigureIllustration scene={template.illustration} label={`${template.name} 참고 동작 일러스트`} className="aspect-square" />
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-semibold text-primary">{plan.title} · {item.sortOrder}번 운동</p>
          <h2 id="exercise-title" className="text-2xl font-bold text-navy">{template.name}</h2>
          <p className="text-[15px] leading-relaxed text-ink-2">{template.description}</p>
          <dl className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <div><dt className="inline text-ink-2">목표 </dt><dd className="tabular inline font-semibold text-ink">{item.targetSets ?? 1}세트 × {reps}회</dd></div>
            <div><dt className="inline text-ink-2">기준 각도 </dt><dd className="tabular inline font-semibold text-ink">{start}° → {target}°</dd></div>
            <div><dt className="inline text-ink-2">추적 관절 </dt><dd className="inline font-semibold text-ink">{template.jointLabel}</dd></div>
          </dl>
          {item.therapistInstruction ? <p className="mt-1 border-l-2 border-primary pl-3 text-[14.5px] text-ink">치료사 안내: {item.therapistInstruction}</p> : null}
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* 중앙: 영상 분석 */}
        <section aria-labelledby="motion-stage" className="flex min-w-0 flex-col gap-3">
          <h2 id="motion-stage" className="sr-only">실시간 영상 분석 영역</h2>
          <CameraViewport
            label={`${template.name} 분석 화면. 상태 ${meta.label}, ${vm.repetitions}회`}
            topLeft={
              <>
                <StageChip tone={running ? "live" : "neutral"}>{running ? "● 측정 중" : meta.label}</StageChip>
                <StageChip tone="demo">시연용 스켈레톤 · 카메라 미사용</StageChip>
              </>
            }
            topRight={<StageChip>연결: 시연 모드</StageChip>}
            bottom={
              lost ? (
                <p className="rounded-md bg-[#78350f]/90 px-3 py-2 text-[13px] text-white" role="status">
                  팔이 화면에서 벗어났어요. 카메라와 거리를 조금 넓혀 주세요. (인식 실패 구간 시연)
                </p>
              ) : (
                <p className="tabular rounded-md bg-[#12243B]/85 px-3 py-2 text-[13px] text-[#dbe5f2]">
                  {template.jointLabel} {vm.currentAngle == null ? "—" : `${Math.round(vm.currentAngle)}°`} · 목표 {target}° · 경과 {formatDuration(vm.elapsedMs)}
                </p>
              )
            }
          >
            <PoseCanvas
              landmarks={poseFor(template, vm.currentAngle)}
              highlight={cfg.trackedJoints}
              angles={status === "CREATED" ? [] : [{ joint: cfg.trackedJoints[1] ?? 14, value: vm.currentAngle }]}
              minVisibility={lost ? 2 : 0.5}
              demoLabel="DEMO SKELETON — 실제 인식 결과 아님"
            />
          </CameraViewport>
          <div className="flex flex-wrap items-center gap-2">
            {status === "CREATED" ? (
              <Button size="lg" leadingIcon={<Play aria-hidden className="size-4" />} onClick={() => (setStatus("IN_PROGRESS"), pb.play())}>
                세션 시작
              </Button>
            ) : null}
            {running ? (
              <Button size="lg" variant="secondary" leadingIcon={<Pause aria-hidden className="size-4" />} onClick={() => (pb.pause(), setStatus("PAUSED"))}>
                일시 정지
              </Button>
            ) : null}
            {status === "PAUSED" ? (
              <Button size="lg" leadingIcon={<Play aria-hidden className="size-4" />} onClick={() => (setStatus("IN_PROGRESS"), pb.play())}>
                재개
              </Button>
            ) : null}
            {running || status === "PAUSED" ? (
              <>
                <Button size="lg" variant="secondary" leadingIcon={<CircleStop aria-hidden className="size-4" />} onClick={() => (pb.pause(), setStatus(vm.validFrameRatio < 0.6 && scenario === "dropout" ? "FAILED" : "COMPLETED"))}>
                  세션 종료
                </Button>
                <Button size="lg" variant="ghost" className="text-danger" leadingIcon={<XCircle aria-hidden className="size-4" />} onClick={() => (pb.pause(), setConfirmCancel(true))}>
                  취소
                </Button>
              </>
            ) : null}
            {ended ? (
              <Button size="lg" variant="secondary" leadingIcon={<RotateCcw aria-hidden className="size-4" />} onClick={reset}>
                다시 하기 (초기화)
              </Button>
            ) : null}
            <label className="ml-auto flex items-center gap-2 text-[13px] text-ink-2">
              시연 시나리오
              <select value={scenario} disabled={status !== "CREATED"} onChange={(e) => setScenario(e.target.value as "normal" | "dropout")} className="h-9 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink">
                <option value="normal">정상 인식</option>
                <option value="dropout">인식 실패 구간 포함</option>
              </select>
            </label>
          </div>
        </section>

        {/* 우측: 측정값 */}
        <aside aria-label="측정값 및 진행 정보" className="flex flex-col gap-4">
          <AnalysisStatus tone={meta.tone} code={status === "PAUSED" ? "PAUSED (UI)" : status} label={meta.label} description={meta.description} />
          <div className="rounded-lg border border-line bg-surface p-5">
            <MotionCounter count={status === "CREATED" ? 0 : vm.repetitions} target={reps} set={set} totalSets={item.targetSets} />
            <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 text-sm">
              <div><dt className="text-ink-2">수행 시간</dt><dd className="tabular text-xl font-bold text-navy">{formatDuration(vm.elapsedMs)}</dd></div>
              <div><dt className="text-ink-2">현재 각도</dt><dd className="tabular text-xl font-bold text-navy">{vm.currentAngle == null ? "—" : `${Math.round(vm.currentAngle)}°`}</dd></div>
              <div><dt className="text-ink-2">목표 횟수</dt><dd className="tabular font-semibold text-ink">{reps}회</dd></div>
              <div><dt className="text-ink-2">연결 상태</dt><dd className="font-semibold text-ink">시연 모드 (서버 미연결)</dd></div>
            </dl>
            {item.targetSets && item.targetSets > 1 && ended && status === "COMPLETED" && set < item.targetSets ? (
              <Button className="mt-4 w-full" variant="secondary" onClick={() => (setSet((s) => s + 1), reset())}>
                다음 세트 ({set + 1}/{item.targetSets}) 시작 준비
              </Button>
            ) : null}
          </div>
          <div className="rounded-lg border border-line bg-surface p-5">
            <MeasurementQuality validFrameRatio={status === "CREATED" ? null : vm.validFrameRatio} compact />
          </div>
        </aside>
      </div>

      <section className="rounded-lg border border-line bg-surface p-5" aria-label="관절 각도 그래프">
        <ChartFrame
          title={`${template.jointLabel} 각도 변화`}
          description="x축: 세션 경과 시간(초) · y축: 관절 각도(°) · 점선: 시작·목표 기준 · 인식 실패 프레임은 선이 끊깁니다"
          source="시연용 가상 시계열 (syntheticAngleSeries)"
          period={`이번 세션 · ${formatDuration(vm.elapsedMs)} 경과`}
          height={240}
          empty={status === "CREATED"}
          emptyText="세션을 시작하면 각도 그래프가 그려집니다"
          table={{
            caption: "관절 각도 시계열 (1초 간격 요약)",
            columns: ["경과(초)", "각도(°)", "신뢰도"],
            rows: samples.filter((s) => s.tMs <= pb.positionMs && s.tMs % 1000 === 0).map((s) => [s.tMs / 1000, s.angle ?? "인식 안 됨", s.confidence.toFixed(2)]),
          }}
        >
          <LazyTimeSeriesChart samples={samples} label={template.jointLabel} revealUntilMs={pb.positionMs} playheadMs={pb.positionMs} targetAngle={target} startAngle={start} />
        </ChartFrame>
      </section>
      <Disclaimer />
      <p className="text-[13px] text-ink-2">운동의 적합성·통증 원인·치료 효과는 AI가 판단하지 않습니다. 불편감이 있으면 운동을 멈추고 담당 치료사에게 알려 주세요.</p>

      <Dialog
        open={confirmCancel}
        onClose={() => (setConfirmCancel(false), status === "IN_PROGRESS" && pb.play())}
        title="세션을 취소할까요?"
        description="취소한 세션은 수행 기록에 포함되지 않습니다."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmCancel(false)}>계속하기</Button>
            <Button variant="danger" onClick={() => (setConfirmCancel(false), setStatus("CANCELLED"))}>세션 취소</Button>
          </>
        }
      />
    </div>
  );
}
