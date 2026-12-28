import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";
import { formatDateTime, formatPercent } from "@/utils/format";

export const metadata: Metadata = { title: "자세 측정 기록" };
const DIR = { FRONT: "정면", SIDE: "측면", BACK: "후면" } as const;

export default async function AssessmentsPage() {
  const list = (await repositories.assessments.listPosture(DEMO_PATIENT.id)).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  return (
    <>
      <PageHeader title="자세 측정 기록" badges={<DemoBadge />} actions={<ButtonLink href="/patient/assessments/new" size="lg">새 측정</ButtonLink>} />
      <ul className="flex flex-col gap-2">
        {list.map((a) => (
          <li key={a.id}>
            <Link href={`/patient/assessments/${a.id}`} className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-line bg-surface px-4 py-4 hover:border-primary">
              <span className="tabular w-40 text-[15px] font-semibold text-ink">{formatDateTime(a.capturedAt)}</span>
              <span className="text-[16px] text-ink">{DIR[a.captureDirection ?? "FRONT"]} 촬영</span>
              <span className="tabular text-[14px] text-ink-2">유효 프레임 {formatPercent(a.validFrameRatio)}</span>
              <span className="ml-auto"><StatusBadge kind="assessment" status={a.status} /></span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
