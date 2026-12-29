import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { DemoBadge } from "@/components/ui/demo-notice";
import { IntegrationPending } from "@/components/ui/integration-pending";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientProfileReal } from "@/features/patient/patient-profile-real";
import { DEMO_PATIENT } from "@/mocks/patients";
import { formatDate } from "@/utils/format";

export const metadata: Metadata = { title: "내 정보" };

export default function ProfilePage() {
  const p = DEMO_PATIENT;
  return (
    <>
      <PageHeader title="내 정보" />
      <ModeSwitch auth={<PatientProfileReal />} demo={<><DemoBadge className="mb-3" /><section className="flex flex-col gap-5 rounded-lg border border-line bg-surface p-6 sm:flex-row sm:items-center">
        <Avatar name={p.displayName} size="lg" />
        <dl className="grid flex-1 gap-4 sm:grid-cols-4">
          <div><dt className="text-[13px] text-ink-2">이름(가명)</dt><dd className="text-lg font-bold text-navy">{p.displayName}</dd></div>
          <div><dt className="text-[13px] text-ink-2">환자 코드</dt><dd className="font-mono text-[15px] text-ink">{p.patientCode}</dd></div>
          <div><dt className="text-[13px] text-ink-2">담당 치료사</dt><dd className="text-[15px] text-ink">{p.therapistName}</dd></div>
          <div><dt className="text-[13px] text-ink-2">등록일</dt><dd className="tabular text-[15px] text-ink">{formatDate(p.registeredAt)}</dd></div>
        </dl>
      </section><IntegrationPending className="mt-5" title="프로필 수정" step="실제 로그인">실명·연락처·주소는 수집하지 않습니다. 실제 로그인 후 설정에서 이름을 수정할 수 있습니다.</IntegrationPending></>} />
    </>
  );
}
