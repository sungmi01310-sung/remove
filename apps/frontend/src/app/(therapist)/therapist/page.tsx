import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TherapistDashboardReal } from "@/features/rehab/therapist/dashboard-real";
import { TherapistDashboard } from "@/features/therapist/therapist-dashboard";
import { DEMO_TODAY } from "@/mocks/constants";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";
import { formatMonthDay } from "@/utils/format";

export const metadata: Metadata = { title: "치료사 대시보드" };

export default async function TherapistHome() {
  const r = repositories;
  const [patients, schedules, notes, consultations, sessions, posture, jobs] = await Promise.all([
    r.patients.list(), r.schedules.list(), r.consultations.listNotes(), r.consultations.list(), r.motion.listSessions(DEMO_PATIENT.id), r.assessments.listAllPosture(), r.admin.aiJobs(),
  ]);
  return (
    <ModeSwitch
      demo={
        <>
          <PageHeader title="대시보드" description={`${formatMonthDay(DEMO_TODAY)} · 데모 치료사 A1`} actions={<><ButtonLink href="/therapist/plans/new" variant="secondary" size="sm">재활 계획 등록</ButtonLink><ButtonLink href="/therapist/patients" size="sm">환자 관리</ButtonLink></>} />
          <TherapistDashboard patients={patients} schedules={schedules} notes={notes} consultations={consultations} sessions={sessions} posture={posture} jobs={jobs} todayKey={formatMonthDay(DEMO_TODAY)} />
        </>
      }
      auth={
        <>
          <PageHeader title="대시보드" description="오늘의 환자 관리 현황 · 담당 환자 범위의 실제 데이터" actions={<><ButtonLink href="/therapist/exercises" variant="secondary" size="sm">운동 라이브러리</ButtonLink><ButtonLink href="/therapist/patients" size="sm">담당 환자</ButtonLink></>} />
          <TherapistDashboardReal />
        </>
      }
    />
  );
}
