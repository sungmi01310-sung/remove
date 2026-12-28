import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { repositories } from "@/repositories";
import { formatDateTime, formatPercent } from "@/utils/format";

export const metadata: Metadata = { title: "초기 측정" };
const DIR = { FRONT: "정면", SIDE: "측면", BACK: "후면" } as const;

export default async function TherapistAssessmentsPage() {
  const [list, patients] = await Promise.all([repositories.assessments.listAllPosture(), repositories.patients.list()]);
  const rows = [...list].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  return (
    <>
      <PageHeader title="초기 측정" description="치료실에서 같은 조건으로 측정한 자세 기록입니다." badges={<DemoBadge />} actions={<ButtonLink href="/therapist/assessments/new" size="sm">새 측정</ButtonLink>} />
      <div role="region" aria-label="측정 기록 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">자세 측정 기록</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">측정 일시</th><th scope="col" className="px-4 py-2.5">환자</th><th scope="col" className="px-4 py-2.5">방향</th><th scope="col" className="px-4 py-2.5 text-right">유효 프레임</th><th scope="col" className="px-4 py-2.5">상태</th><th scope="col" className="px-4 py-2.5"><span className="sr-only">상세</span></th></tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((a) => {
              const p = patients.find((x) => x.id === a.patientId);
              return (
                <tr key={a.id}>
                  <td className="tabular px-4 py-3">{formatDateTime(a.capturedAt)}</td>
                  <td className="px-4 py-3"><span className="font-mono text-[12.5px]">{p?.patientCode}</span> {p?.displayName}</td>
                  <td className="px-4 py-3">{DIR[a.captureDirection ?? "FRONT"]}</td>
                  <td className="tabular px-4 py-3 text-right">{formatPercent(a.validFrameRatio)}</td>
                  <td className="px-4 py-3"><StatusBadge kind="metric" status={a.validFrameRatio >= 0.8 ? "VALID" : "LOW_CONFIDENCE"} /></td>
                  <td className="px-4 py-3 text-right"><Link href={`/therapist/assessments/${a.id}`} className="font-semibold text-primary hover:underline">상세<span className="sr-only"> {formatDateTime(a.capturedAt)}</span></Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
