import type { Metadata } from "next";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PageHeader } from "@/components/layout/page-header";
import { PatientHomeReal } from "@/features/rehab/patient/home-real";
import { PatientHome } from "@/features/patient/patient-home";
import { DEMO_TODAY } from "@/mocks/constants";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";
import { formatMonthDay } from "@/utils/format";

export const metadata: Metadata = { title: "환자 홈" };

async function DemoPatientHome() {
  const r = repositories;
  const [patient, plans, templates, schedules, feedback, sessions, posture] = await Promise.all([
    r.patients.get(DEMO_PATIENT.id),
    r.plans.list({ patientId: DEMO_PATIENT.id }),
    r.plans.listTemplates(),
    r.schedules.list({ patientId: DEMO_PATIENT.id }),
    r.schedules.feedback(DEMO_PATIENT.id),
    r.motion.listSessions(DEMO_PATIENT.id),
    r.assessments.listPosture(DEMO_PATIENT.id),
  ]);
  const isToday = (iso: string) => formatMonthDay(iso) === formatMonthDay(DEMO_TODAY);
  const latestFront = posture.filter((p) => p.captureDirection === "FRONT").sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0] ?? null;
  return (
    <PatientHome
      patient={patient!}
      plan={plans.find((p) => p.status === "ACTIVE") ?? null}
      templates={templates}
      today={schedules.filter((s) => isToday(s.scheduledAt))}
      upcoming={schedules.filter((s) => s.status === "SCHEDULED" && !isToday(s.scheduledAt) && s.scheduledAt > DEMO_TODAY)}
      feedback={feedback[0] ?? null}
      sessions={sessions}
      posture={latestFront}
      todayLabel={`${formatMonthDay(DEMO_TODAY)} · 시연 기준일`}
    />
  );
}

export default function PatientHomePage() {
  return <ModeSwitch demo={<DemoPatientHome />} auth={<><PageHeader title="홈" description="오늘의 운동과 재활 진행 상황입니다." /><PatientHomeReal /></>} />;
}
