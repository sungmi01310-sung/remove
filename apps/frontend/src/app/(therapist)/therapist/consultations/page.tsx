import { ModeSwitch } from "@/components/layout/shell-mode";
import { ConsultationPatientPicker } from "@/features/consultations/routes";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { repositories } from "@/repositories";
import { formatDateTime, formatDuration } from "@/utils/format";

export const metadata: Metadata = { title: "상담 관리" };
const STT = { PENDING: "대기", PROCESSING: "처리 중", COMPLETED: "완료", FAILED: "실패" } as const;
const CS = { SCHEDULED: "예정", IN_PROGRESS: "진행 중", COMPLETED: "완료", CANCELLED: "취소" } as const;

async function DemoConsultationsPage() {
  const list = await repositories.consultations.list();
  return (
    <>
      <PageHeader title="상담 관리" description="상담 음성 → 원문 → SOAP 초안 → 치료사 승인 흐름을 관리합니다." badges={<DemoBadge />} />
      <div role="region" aria-label="상담 목록 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">상담 목록</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">세션 ID</th><th scope="col" className="px-4 py-2.5">일시</th><th scope="col" className="px-4 py-2.5">환자</th><th scope="col" className="px-4 py-2.5 text-right">길이</th><th scope="col" className="px-4 py-2.5">상담</th><th scope="col" className="px-4 py-2.5">음성 인식</th><th scope="col" className="px-4 py-2.5">치료 일지</th></tr></thead>
          <tbody className="divide-y divide-line">
            {list.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-3"><Link href={`/therapist/consultations/${c.id}`} className="font-mono font-semibold text-primary hover:underline">{c.sessionCode}</Link></td>
                <td className="tabular px-4 py-3">{formatDateTime(c.startedAt ?? c.scheduledAt)}</td>
                <td className="px-4 py-3"><span className="font-mono text-[12.5px]">{c.patientCode}</span> {c.patientName}{!c.audioConsent ? <Badge tone="warning" className="ml-2">녹음 미동의</Badge> : null}</td>
                <td className="tabular px-4 py-3 text-right">{formatDuration(c.durationMs)}</td>
                <td className="px-4 py-3">{CS[c.status]}</td>
                <td className="px-4 py-3"><Badge tone={c.sttStatus === "FAILED" ? "danger" : c.sttStatus === "COMPLETED" ? "success" : "neutral"}>{STT[c.sttStatus]}</Badge></td>
                <td className="px-4 py-3">{c.noteStatus ? <StatusBadge kind="note" status={c.noteStatus} /> : <span className="text-ink-3">없음</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function ConsultationsPage() {
  return <ModeSwitch demo={<DemoConsultationsPage />} auth={<><PageHeader title="상담 관리" description="담당 환자를 선택해 상담을 녹음하고 AI 전사 초안을 검토합니다(STEP 14). SOAP 치료 일지 자동 생성은 아직 연결되지 않았습니다(STEP 15)." /><ConsultationPatientPicker /></>} />;
}
