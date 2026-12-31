import { ModeSwitch } from "@/components/layout/shell-mode";
import { ConsultationPatientPicker } from "@/features/consultations/routes";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { repositories } from "@/repositories";
import { formatDateTime } from "@/utils/format";

export const metadata: Metadata = { title: "AI 치료 일지" };

async function DemoNotesPage() {
  const notes = await repositories.consultations.listNotes();
  return (
    <>
      <PageHeader title="AI 치료 일지" description="AI 초안은 치료사가 검토·승인해야 기록으로 확정됩니다." badges={<DemoBadge />} />
      <ul className="flex flex-col gap-2">
        {notes.map((n) => (
          <li key={n.id}>
            <Link href={`/therapist/notes/${n.id}`} className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-line bg-surface p-4 hover:border-primary ${n.status === "APPROVED" ? "" : "shadow-[inset_3px_0_0_#5B4BC4]"}`}>
              <span className="font-semibold text-ink">{n.patientName} 상담 일지</span>
              <span className="font-mono text-[12.5px] text-ink-2">{n.patientCode} · v{n.version}</span>
              <span className="tabular text-[13px] text-ink-2">{formatDateTime(n.createdAt)}</span>
              <span className="ml-auto"><StatusBadge kind="note" status={n.status} /></span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 담당 환자를 골라 상담 기록에서 작성(가상 결과 미표시) */
export default function NotesPage() {
  return <ModeSwitch demo={<DemoNotesPage />} auth={<><PageHeader title="AI 치료 일지" description="치료 일지는 상담마다 만듭니다. 환자의 상담 기록에서 전사본을 확정한 뒤 AI 초안을 만들고 검토하세요." /><ConsultationPatientPicker /></>} />;
}
