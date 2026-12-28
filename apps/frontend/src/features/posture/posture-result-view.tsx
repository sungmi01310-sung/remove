import { JointMetricTable } from "@/components/ai/joint-metric-table";
import { MeasurementQuality } from "@/components/ai/measurement-quality";
import { ModelVersionInfo } from "@/components/ai/model-version-info";
import { PoseCanvas } from "@/components/ai/pose-canvas";
import { Disclaimer, DemoNotice } from "@/components/ui/demo-notice";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { POSTURE_METRIC_LABELS } from "@/mocks/assessments";
import type { PostureAssessmentDetail } from "@/types/domain";
import { formatDateTime } from "@/utils/format";

const DIR = { FRONT: "정면", SIDE: "측면", BACK: "후면" } as const;

/** 저장된 자세 측정 결과 상세 (환자·치료사 공용) */
export function PostureResultView({ assessment, previous }: { assessment: PostureAssessmentDetail; previous?: PostureAssessmentDetail }) {
  const dir = assessment.captureDirection ?? "FRONT";
  return (
    <div className="flex flex-col gap-5">
      <DemoNotice />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <figure className="flex flex-col gap-2">
          <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-lg bg-[#0B1626]">
            <PoseCanvas landmarks={assessment.landmarks} highlight={[11, 12, 23, 24]} referenceLines={dir !== "SIDE"} demoLabel="DEMO SKELETON — 실제 인식 결과 아님" />
          </div>
          <figcaption className="text-[12.5px] text-ink-2">{DIR[dir]} 측정 · 원본 영상은 저장하지 않고 관절 좌표만 표시합니다.</figcaption>
        </figure>
        <div className="flex min-w-0 flex-col gap-5">
          <Panel
            title={`${DIR[dir]} 자세 측정 결과`}
            meta={<span className="tabular">{formatDateTime(assessment.capturedAt)} · 출처 {assessment.origin.source}</span>}
            action={<StatusBadge kind="assessment" status={assessment.status} />}
          >
            <JointMetricTable metrics={assessment.metrics} previous={previous?.metrics} labels={POSTURE_METRIC_LABELS} caption="자세 지표" />
            {previous ? <p className="mt-2 text-[12.5px] text-ink-2">이전 대비: {formatDateTime(previous.capturedAt)} 같은 방향 측정과의 차이</p> : null}
          </Panel>
          <div className="grid min-w-0 gap-5 md:grid-cols-2">
            <Panel title="측정 품질"><MeasurementQuality validFrameRatio={assessment.validFrameRatio} qualityScore={assessment.qualityScore} /></Panel>
            <Panel title="분석 버전">
              <ModelVersionInfo entries={[{ component: "자세 랜드마크", name: "MediaPipe Pose (예정)", version: "미연결 — STEP 08", kind: "MODEL" }, { component: "자세 지표 계산", name: "demo-posture-geometry", version: assessment.algorithmVersion ?? "—", kind: "ALGORITHM" }]} />
            </Panel>
          </div>
        </div>
      </div>
      <Disclaimer />
    </div>
  );
}
