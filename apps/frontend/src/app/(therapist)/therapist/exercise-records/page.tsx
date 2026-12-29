import { ModeSwitch } from "@/components/layout/shell-mode";
import { RecentSessionsReal } from "@/features/rehab/history-real";
import type { Metadata } from "next";
import Link from "next/link";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LazyBarChart } from "@/components/charts/lazy";
import { SERIES } from "@/components/charts/palette";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { Panel } from "@/components/ui/panel";
import { repositories } from "@/repositories";
import { formatDateTime } from "@/utils/format";

export const metadata: Metadata = { title: "운동 수행 현황" };

async function DemoExerciseRecordsPage() {
  const patients = (await repositories.patients.list()).filter((p) => p.recentSessions.planned > 0);
  const data = patients.map((p) => ({ code: p.patientCode.replace("DEMO-P-", "P"), completed: p.recentSessions.completed, planned: p.recentSessions.planned }));
  return (
    <>
      <PageHeader title="운동 수행 현황" description="계획이 있는 환자의 최근 7일 수행 세션 수입니다. 수행률로 치료 효과를 판단하지 않습니다." badges={<DemoBadge />} />
      <Panel title="환자별 최근 7일 세션" className="mb-6">
        <ChartFrame
          title="계획 대비 완료 세션"
          description="세로축: 세션 수(회) · 가로축: 환자 코드"
          source="시연용 가상 데이터 · mocks/patients.ts"
          period="2026-12-22 ~ 2026-12-28 (시연 기준)"
          legend={[{ label: "완료", color: SERIES[0] }, { label: "계획", color: SERIES[1] }]}
          height={280}
          table={{ caption: "환자별 세션", columns: ["환자", "완료", "계획"], rows: data.map((d) => [d.code, d.completed, d.planned]) }}
        >
          <LazyBarChart data={data} categoryKey="code" series={[{ key: "completed", label: "완료", color: SERIES[0] }, { key: "planned", label: "계획", color: SERIES[1] }]} xLabel="환자" yLabel="세션 (회)" yUnit="회" />
        </ChartFrame>
      </Panel>
      <ul className="grid gap-2 md:grid-cols-2">
        {patients.map((p) => (
          <li key={p.id}>
            <Link href={`/therapist/patients/${p.id}`} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface p-4 hover:border-primary">
              <span><span className="font-semibold text-ink">{p.displayName}</span> <span className="font-mono text-[12px] text-ink-2">{p.patientCode}</span><span className="block text-[13px] text-ink-2">최근 세션 {p.lastSessionAt ? formatDateTime(p.lastSessionAt) : "없음"}</span></span>
              <span className="tabular text-lg font-bold text-navy">{p.recentSessions.completed}/{p.recentSessions.planned}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 실제 API 화면 */
export default function ExerciseRecordsPage() {
  return <ModeSwitch demo={<DemoExerciseRecordsPage />} auth={<><PageHeader title="운동 수행 현황" /><RecentSessionsReal /></>} />;
}
