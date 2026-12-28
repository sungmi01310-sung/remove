"use client";

import { Camera, Play, RotateCcw, Save, Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { CaptureDirection } from "@remove/shared-types";
import { AnalysisStatus } from "@/components/ai/analysis-status";
import { CameraViewport, StageChip } from "@/components/ai/camera-viewport";
import { JointMetricTable } from "@/components/ai/joint-metric-table";
import { MeasurementQuality } from "@/components/ai/measurement-quality";
import { PoseCanvas } from "@/components/ai/pose-canvas";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Disclaimer } from "@/components/ui/demo-notice";
import { Metric } from "@/components/ui/metric";
import { Tabs } from "@/components/ui/tabs";
import { POSTURE_METRIC_LABELS } from "@/mocks/assessments";
import { toast } from "@/stores/toast-store";
import type { PostureAssessmentDetail } from "@/types/domain";
import { formatDateTime } from "@/utils/format";
import { POSTURE_STATE_META, type DemoScenario, type PostureUiState } from "./posture-state";

const DIRECTIONS: Array<{ id: CaptureDirection; label: string }> = [
  { id: "FRONT", label: "정면" },
  { id: "SIDE", label: "측면" },
  { id: "BACK", label: "후면" },
];

export interface PostureWorkspaceProps {
  /** 방향별 시연 결과 */
  results: Partial<Record<CaptureDirection, PostureAssessmentDetail>>;
  /** 비교용 이전 측정(정면) */
  previous?: PostureAssessmentDetail;
}

/**
 * AI 자세 분석 작업 공간 (좌 65% 영상 / 우 35% 결과).
 * STEP 04: 카메라를 열지 않고 상태 전이와 결과 표시 구조를 시연한다. 스켈레톤·수치는 가상 데이터.
 * STEP 08: getUserMedia + MediaPipe Pose 연결 시 CAMERA_PERMISSION_REQUIRED/READY/CAPTURING 상태에 실제 입력이 들어온다.
 */
export function PostureWorkspace({ results, previous }: PostureWorkspaceProps) {
  const [direction, setDirection] = useState<CaptureDirection>("FRONT");
  const [state, setState] = useState<PostureUiState>("IDLE");
  const [scenario, setScenario] = useState<DemoScenario>("normal");
  const [consentOpen, setConsentOpen] = useState(false);
  const [progress, setProgress] = useState(0);

  const result = results[direction];
  const effectiveScenario: DemoScenario = scenario === "normal" && result && result.metrics.some((m) => m.status === "LOW_CONFIDENCE") ? "low" : scenario;

  // CAPTURING → PROCESSING → 결과 (시연 타이머)
  useEffect(() => {
    if (state === "CAPTURING") {
      const id = setInterval(() => setProgress((p) => Math.min(1, p + 0.05)), 150);
      const done = setTimeout(() => setState(effectiveScenario === "error" ? "ERROR" : "PROCESSING"), 3000);
      return () => (clearInterval(id), clearTimeout(done));
    }
    if (state === "PROCESSING") {
      const t = setTimeout(() => setState(effectiveScenario === "low" ? "LOW_CONFIDENCE" : "COMPLETED"), 1400);
      return () => clearTimeout(t);
    }
  }, [state, effectiveScenario]);

  const meta = POSTURE_STATE_META[state];
  const hasResult = state === "COMPLETED" || state === "LOW_CONFIDENCE";
  const live = state === "READY" || state === "CAPTURING" || state === "PROCESSING" || hasResult;
  const metric = (code: string) => result?.metrics.find((m) => m.metricCode === code) ?? null;
  const prevMetric = (code: string) => (direction === "FRONT" ? previous?.metrics.find((m) => m.metricCode === code) : undefined);
  const delta = (code: string) => {
    const a = metric(code)?.value;
    const b = prevMetric(code)?.value;
    return a != null && b != null ? a - b : undefined;
  };

  const angles = useMemo(() => {
    if (!result || !hasResult) return [];
    const v = (c: string) => result.metrics.find((m) => m.metricCode === c)?.value ?? null;
    return [
      { joint: 13, value: v("LEFT_ELBOW_ANGLE") },
      { joint: 14, value: v("RIGHT_ELBOW_ANGLE") },
      { joint: 25, value: v("LEFT_KNEE_ANGLE") },
      { joint: 26, value: v("RIGHT_KNEE_ANGLE") },
    ].filter((a) => a.value != null);
  }, [result, hasResult]);

  const reset = () => {
    setState("IDLE");
    setProgress(0);
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]">
      {/* 좌: 영상 분석 영역 */}
      <section aria-labelledby="stage-title" className="flex min-w-0 flex-col gap-4">
        <h2 id="stage-title" className="sr-only">카메라 및 영상 분석 영역</h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            variant="segmented"
            ariaLabel="촬영 방향"
            items={DIRECTIONS.map((d) => ({ id: d.id, label: d.label }))}
            value={direction}
            onValueChange={(id) => {
              setDirection(id as CaptureDirection);
              if (state !== "IDLE" && state !== "CAMERA_PERMISSION_REQUIRED") setState("READY");
            }}
          
          />
          <label className="flex items-center gap-2 text-[13px] text-ink-2">
            <span>시연 시나리오</span>
            <select value={scenario} onChange={(e) => setScenario(e.target.value as DemoScenario)} className="h-9 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink" disabled={state === "CAPTURING" || state === "PROCESSING"}>
              <option value="normal">정상 측정</option>
              <option value="low">낮은 신뢰도</option>
              <option value="error">관절 미검출 오류</option>
            </select>
          </label>
        </div>

        <CameraViewport
          label={`${DIRECTIONS.find((d) => d.id === direction)?.label} 자세 측정 화면. 현재 상태: ${meta.label}`}
          dimmed={state === "PROCESSING"}
          topLeft={
            <>
              <StageChip tone={state === "CAPTURING" ? "live" : "neutral"}>{state === "CAPTURING" ? "● 캡처 중" : DIRECTIONS.find((d) => d.id === direction)?.label}</StageChip>
              {live ? <StageChip tone="demo">시연용 스켈레톤 · 카메라 미사용</StageChip> : null}
            </>
          }
          topRight={state === "CAPTURING" ? <StageChip tone="live"><span className="tabular">{Math.round(progress * 90)}</span>/90 프레임</StageChip> : undefined}
          bottom={
            state === "CAPTURING" ? (
              <div className="h-1.5 overflow-hidden rounded-sm bg-white/20"><div className="h-full bg-[#7FB0FF] transition-[width]" style={{ width: `${progress * 100}%` }} /></div>
            ) : state === "ERROR" ? (
              <p className="rounded-md bg-[#7f1d1d]/90 px-3 py-2 text-[13px] text-white">다리가 화면에서 잘렸어요. 한 걸음 뒤로 가 주세요.</p>
            ) : undefined
          }
          placeholder={
            state === "CAMERA_PERMISSION_REQUIRED" ? (
              <>
                <Camera aria-hidden className="size-10" />
                <p className="text-[15px] font-semibold text-white">카메라 사용 권한이 필요합니다</p>
                <p className="max-w-sm text-[13px]">영상은 기기에서 관절 좌표만 추출하는 구조로 설계되어 있습니다. 시연 모드에서는 실제 카메라를 켜지 않습니다.</p>
              </>
            ) : undefined
          }
        >
          {live && result ? (
            <PoseCanvas
              landmarks={result.landmarks}
              highlight={direction === "SIDE" ? [11, 23, 25, 27] : [11, 12, 23, 24]}
              angles={angles}
              referenceLines={direction !== "SIDE" && hasResult}
              minVisibility={0.5}
              demoLabel="DEMO SKELETON — 실제 인식 결과 아님"
            />
          ) : null}
        </CameraViewport>

        <div className="flex flex-wrap gap-2">
          {state === "IDLE" ? (
            <Button leadingIcon={<Camera aria-hidden className="size-4" />} onClick={() => setState("CAMERA_PERMISSION_REQUIRED")}>
              카메라 시작
            </Button>
          ) : null}
          {state === "CAMERA_PERMISSION_REQUIRED" ? (
            <Button leadingIcon={<Camera aria-hidden className="size-4" />} onClick={() => setConsentOpen(true)}>
              권한 안내 확인
            </Button>
          ) : null}
          <Button leadingIcon={<Play aria-hidden className="size-4" />} disabled={state !== "READY"} onClick={() => (setProgress(0), setState("CAPTURING"))}>
            측정 시작
          </Button>
          <Button variant="secondary" leadingIcon={<Square aria-hidden className="size-4" />} disabled={state !== "CAPTURING"} onClick={() => setState("READY")}>
            측정 종료
          </Button>
          {state !== "IDLE" ? (
            <Button variant="ghost" leadingIcon={<RotateCcw aria-hidden className="size-4" />} onClick={reset}>
              처음으로
            </Button>
          ) : null}
        </div>
        <ul className="grid gap-x-6 gap-y-1.5 text-[13.5px] text-ink-2 sm:grid-cols-3">
          <li>· 카메라는 허리 높이, 약 2.5m 거리</li>
          <li>· 머리부터 발끝까지 화면 안에</li>
          <li>· 몸에 붙는 옷, 정면 조명</li>
        </ul>
      </section>

      {/* 우: 측정 정보 및 결과 */}
      <section aria-labelledby="result-title" className="flex min-w-0 flex-col gap-4">
        <h2 id="result-title" className="sr-only">측정 정보 및 분석 결과</h2>
        <AnalysisStatus tone={meta.tone} code={state} label={meta.label} description={meta.description} />
        <div className="rounded-lg border border-line bg-surface">
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <h3 className="text-[15px] font-bold text-navy">측정 결과</h3>
            {hasResult && result ? <span className="tabular text-[12.5px] text-ink-2">{formatDateTime(result.capturedAt)} 기준</span> : null}
          </div>
          {hasResult && result ? (
            <div className="flex flex-col gap-5 px-5 py-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
                <Metric label="어깨 기울기" value={metric("SHOULDER_TILT")?.value ?? null} unit="deg" delta={prevMetric("SHOULDER_TILT") ? delta("SHOULDER_TILT") ?? null : undefined} />
                <Metric label="골반 기울기" value={metric("PELVIS_TILT")?.value ?? null} unit="deg" delta={prevMetric("PELVIS_TILT") ? delta("PELVIS_TILT") ?? null : undefined} />
                <Metric label="팔꿈치 각도 (좌/우)" value={metric("LEFT_ELBOW_ANGLE")?.value ?? null} unit="deg" hint={metric("RIGHT_ELBOW_ANGLE")?.value != null ? `오른쪽 ${metric("RIGHT_ELBOW_ANGLE")!.value!.toFixed(1)}°` : "오른쪽 측정 불가"} />
                <Metric label="무릎 각도 (좌/우)" value={metric("LEFT_KNEE_ANGLE")?.value ?? null} unit="deg" hint={metric("RIGHT_KNEE_ANGLE")?.value != null ? `오른쪽 ${metric("RIGHT_KNEE_ANGLE")!.value!.toFixed(1)}°` : "오른쪽 측정 불가"} />
                <Metric label="좌우 위치 차이" value={metric("BODY_CENTER_OFFSET")?.value ?? null} unit="normalized_coordinate" digits={3} hint="화면 폭 대비 정규화 좌표" />
                <Metric label="유효 프레임 비율" value={result.validFrameRatio} unit="ratio" />
              </dl>
              <MeasurementQuality validFrameRatio={result.validFrameRatio} qualityScore={result.qualityScore} />
              <div className="flex flex-wrap gap-2">
                <Button leadingIcon={<Save aria-hidden className="size-4" />} onClick={() => toast.info("시연 모드: 결과가 저장되지 않았습니다", "측정 결과 저장(POST /assessments)은 STEP 08에서 연결됩니다.")}>
                  결과 저장
                </Button>
                <Button variant="secondary" leadingIcon={<RotateCcw aria-hidden className="size-4" />} onClick={() => setState("READY")}>
                  다시 측정
                </Button>
              </div>
              <p className="text-[12px] text-ink-3">알고리즘 {result.algorithmVersion} · 모델 미연결 · 데이터: {result.origin.source}</p>
            </div>
          ) : (
            <p className="px-5 py-8 text-center text-sm text-ink-2">{state === "ERROR" ? "측정값이 없습니다. 실패한 측정은 결과로 저장되지 않습니다." : "측정을 완료하면 결과가 여기에 표시됩니다."}</p>
          )}
        </div>
        <Disclaimer />
      </section>

      {hasResult && result ? (
        <section aria-labelledby="detail-title" className="rounded-lg border border-line bg-surface p-5 xl:col-span-2">
          <h2 id="detail-title" className="text-[15px] font-bold text-navy">관절 지표 상세 {direction === "FRONT" && previous ? <span className="ml-2 text-[13px] font-medium text-ink-2">이전 측정 {formatDateTime(previous.capturedAt)} 대비</span> : null}</h2>
          <div className="mt-3">
            <JointMetricTable metrics={result.metrics} previous={direction === "FRONT" ? previous?.metrics : undefined} labels={POSTURE_METRIC_LABELS} caption="자세 지표 상세" />
          </div>
        </section>
      ) : null}

      <Dialog
        open={consentOpen}
        onClose={() => setConsentOpen(false)}
        title="카메라 사용 안내"
        description="실제 서비스에서는 이 단계에서 카메라 동의와 브라우저 권한을 요청합니다."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConsentOpen(false)}>취소</Button>
            <Button
              onClick={() => {
                setConsentOpen(false);
                setState("READY");
              }}
            >
              시연 계속 (카메라 미사용)
            </Button>
          </>
        }
      >
        <ul className="flex flex-col gap-2 text-sm leading-relaxed text-ink">
          <li><strong>목적</strong> — 자세 지표 계산을 위한 관절 좌표 추출</li>
          <li><strong>처리 위치</strong> — 기기(브라우저)에서 처리, 원본 영상은 기본적으로 저장하지 않음</li>
          <li><strong>철회</strong> — 설정 &gt; 동의 관리에서 언제든 철회</li>
          <li className="text-ink-2">시연 모드에서는 getUserMedia를 호출하지 않으며, 다음 화면의 스켈레톤은 가상 좌표입니다. (실제 연결: STEP 08)</li>
        </ul>
      </Dialog>
    </div>
  );
}
