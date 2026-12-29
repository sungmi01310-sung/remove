import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { GaitPatientSwitch } from "@/features/gait/gait-patient-switch";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "보행 분석" };

async function DemoTherapistGaitPage() {
  const [all, patients] = await Promise.all([repositories.gait.list(), repositories.patients.list()]);
  const ids = [...new Set(all.map((g) => g.patientId))];
  const groups = ids.map((pid) => {
    const p = patients.find((x) => x.id === pid)!;
    return { patientId: pid, label: `${p.displayName} (${p.patientCode})`, analyses: all.filter((g) => g.patientId === pid).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)) };
  });
  return (
    <>
      <PageHeader title="보행 분석" description="측면 보행 영상 분석 결과를 환자별로 확인하고 이전 촬영과 비교합니다. 진단 결과는 제공하지 않습니다." badges={<DemoBadge />} />
      <GaitPatientSwitch groups={groups} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function TherapistGaitPage() {
  return <ModeSwitch demo={<DemoTherapistGaitPage />} auth={<><PageHeader title="AI 보행 분석" /><PendingFeature title="AI 보행 분석" step="STEP 12" description="보행 분석은 아직 연결되지 않았습니다." /></>} />;
}
