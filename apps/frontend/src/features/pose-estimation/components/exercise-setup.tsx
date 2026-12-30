"use client";

import type { AnalyzedBodySide, ExerciseAnalysisCatalogItem, ExerciseCaptureView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { CONVENTION_LABEL, EXERCISE_LABEL, EXERCISE_VIEW_LABEL, METRIC_NAME, SIDE_LABEL } from "../constants/exercise-labels";

export interface ExerciseSelection {
  exerciseTemplateId: string;
  analyzedBodySide: AnalyzedBodySide;
  captureView: ExerciseCaptureView;
}

/** 선택 → 기록·강조에 쓰는 해석 결과. 카탈로그에 없는 조합이면 null(기록 불가) */
export function resolveSelection(catalog: ExerciseAnalysisCatalogItem[], sel: Partial<ExerciseSelection>): { item: ExerciseAnalysisCatalogItem; selection: ExerciseSelection; landmarks: [number, number, number] } | null {
  const item = catalog.find((c) => c.exerciseTemplateId === sel.exerciseTemplateId);
  if (!item || !sel.analyzedBodySide || !item.supportedSides.includes(sel.analyzedBodySide)) return null;
  const views = item.supportedCaptureViews[sel.analyzedBodySide] ?? [];
  const view = sel.captureView && views.includes(sel.captureView) ? sel.captureView : views.length === 1 ? views[0]! : null;
  const landmarks = item.requiredLandmarks[sel.analyzedBodySide];
  if (!view || !landmarks) return null;
  return { item, selection: { exerciseTemplateId: item.exerciseTemplateId, analyzedBodySide: sel.analyzedBodySide, captureView: view }, landmarks };
}

/**
 * STEP 10 운동·측정 측면·촬영 방향 선택. 선택지는 서버 카탈로그(사용 중 분석 정의가 지원하는 조합)만 보여 준다.
 * 촬영 방향은 측면마다 정의가 허용한 값만 고를 수 있다(예: 팔꿈치 왼쪽 = 왼쪽 측면).
 */
export function ExerciseSetup({ catalog, value, onChange, disabled }: { catalog: ExerciseAnalysisCatalogItem[]; value: Partial<ExerciseSelection>; onChange: (v: Partial<ExerciseSelection>) => void; disabled: boolean }) {
  const item = catalog.find((c) => c.exerciseTemplateId === value.exerciseTemplateId);
  const views = item && value.analyzedBodySide ? (item.supportedCaptureViews[value.analyzedBodySide] ?? []) : [];
  const resolved = resolveSelection(catalog, value);
  return (
    <Panel title="측정할 운동" description="운동과 측정할 쪽을 고르면 해당 관절 3개를 화면에 강조하고, 기록 세션에 운동 정보를 함께 저장합니다.">
      <div className="flex flex-col gap-3" data-testid="exercise-setup">
        {catalog.length === 0 ? <Alert tone="warning" title="동작 분석을 지원하는 운동이 없습니다.">기관에 사용 중인 운동 분석 정의가 없으면 운동 동작 분석을 할 수 없습니다.</Alert> : null}
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            운동
            <Select
              data-testid="exercise-select"
              value={value.exerciseTemplateId ?? ""}
              disabled={disabled || catalog.length === 0}
              onChange={(e) => onChange({ exerciseTemplateId: e.target.value || undefined })}
              options={[{ value: "", label: "선택하세요" }, ...catalog.map((c) => ({ value: c.exerciseTemplateId, label: `${c.exerciseName} (${EXERCISE_LABEL[c.exerciseType]})` }))]}
            />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            측정할 쪽
            <Select
              data-testid="exercise-side"
              value={value.analyzedBodySide ?? ""}
              disabled={disabled || !item}
              onChange={(e) => onChange({ exerciseTemplateId: value.exerciseTemplateId, analyzedBodySide: (e.target.value || undefined) as AnalyzedBodySide | undefined })}
              options={[{ value: "", label: "선택하세요" }, ...(item?.supportedSides ?? []).map((s) => ({ value: s, label: SIDE_LABEL[s] }))]}
            />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            촬영 방향
            <Select
              data-testid="exercise-view"
              value={resolved?.selection.captureView ?? value.captureView ?? ""}
              disabled={disabled || views.length === 0}
              onChange={(e) => onChange({ ...value, captureView: (e.target.value || undefined) as ExerciseCaptureView | undefined })}
              options={[...(views.length > 1 ? [{ value: "", label: "선택하세요" }] : []), ...views.map((v) => ({ value: v, label: EXERCISE_VIEW_LABEL[v] }))]}
            />
          </label>
        </div>
        {resolved ? (
          <p className="text-[12.5px] text-ink-2" data-testid="exercise-metric-info">
            측정 지표: {METRIC_NAME[resolved.item.primaryMetric] ?? resolved.item.primaryMetric} · 규약 {CONVENTION_LABEL[resolved.item.angleConvention] ?? resolved.item.angleConvention} · 관절 {resolved.landmarks.join("–")} · 분석 정의 {resolved.item.definitionVersion}
            {resolved.item.thresholdSource === "DEMO_ENGINEERING_CONFIG" ? " (데모 엔지니어링 설정 — 임상 기준 아님)" : ""}
          </p>
        ) : null}
        <p className="text-[12px] text-ink-3">
          카메라를 고정하고, 측면 촬영은 측정하는 쪽 몸이 카메라를 향하게 서 주세요. 화면의 각도는 영상에 투영된 2D 각도이며 각도계로 잰 관절 가동 범위와 같지 않습니다.
        </p>
      </div>
    </Panel>
  );
}
