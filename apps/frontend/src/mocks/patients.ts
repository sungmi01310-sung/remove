import type { RehabPlanStatus } from "@remove/shared-types";
import type { PatientRecord } from "@/types/domain";
import { DEMO_ORG_ID, dayOffset, demoId } from "./constants";
import { demoTherapists } from "./therapists";

type Row = [n: number, therapist: number, registeredDaysAgo: number, plan: RehabPlanStatus | null, lastAssessDaysAgo: number | null, lastSessionDaysAgo: number | null, completed: number, planned: number, area: string, birthYear: number | null, pending: number];

/** 가상 환자 01~14. 이름·출생연도·프로그램은 모두 가상이며 진단명을 포함하지 않는다. */
const rows: Row[] = [
  [1, 0, 62, "ACTIVE", 7, 0, 4, 5, "상지 가동 범위 운동", 1968, 1],
  [2, 0, 48, "ACTIVE", 12, 1, 3, 5, "하지 근력 운동", 1975, 1],
  [3, 0, 41, "ACTIVE", 3, 2, 5, 5, "보행 연습", 1959, 0],
  [4, 1, 35, "DRAFT", 5, null, 0, 0, "균형 운동", 1981, 0],
  [5, 0, 33, "ACTIVE", 18, 6, 1, 4, "상지 가동 범위 운동", 1990, 2],
  [6, 2, 29, "COMPLETED", 25, 21, 0, 0, "하지 근력 운동", 1972, 0],
  [7, 0, 26, "ACTIVE", 9, 0, 5, 6, "보행 연습", 1964, 0],
  [8, 1, 22, "ACTIVE", 4, 1, 2, 3, "균형 운동", 1986, 1],
  [9, 0, 19, null, null, null, 0, 0, "초기 측정 예정", 1979, 0],
  [10, 0, 15, "ACTIVE", 2, 3, 2, 4, "하지 근력 운동", 1995, 0],
  [11, 1, 12, "ACTIVE", 6, 0, 3, 3, "상지 가동 범위 운동", 1957, 0],
  [12, 0, 9, "DRAFT", 1, null, 0, 0, "보행 연습", 1970, 0],
  [13, 2, 6, "ACTIVE", 6, 2, 1, 3, "균형 운동", 1988, 0],
  [14, 0, 3, null, null, null, 0, 0, "초기 측정 예정", null, 0],
];

export const demoPatients: PatientRecord[] = rows.map(([n, t, reg, plan, assess, session, completed, planned, area, birthYear, pending]) => {
  const therapist = demoTherapists[t]!;
  return {
    id: demoId(3, n),
    organizationId: DEMO_ORG_ID,
    patientCode: `DEMO-P-${String(n).padStart(3, "0")}`,
    displayName: `가상 환자 ${String(n).padStart(2, "0")}`,
    birthYear,
    registeredAt: dayOffset(-reg).slice(0, 10),
    therapistId: therapist.id,
    therapistName: therapist.displayName,
    planStatus: plan,
    lastAssessmentAt: assess == null ? null : dayOffset(-assess, "10:20"),
    lastSessionAt: session == null ? null : dayOffset(-session, session === 0 ? "08:10" : "19:40"),
    weeklyAdherence: planned > 0 ? completed / planned : null,
    pendingReviewCount: pending,
    recentSessions: { completed, planned },
    programArea: area,
  };
});

/** 시연 로그인 환자: 가상 환자 01 (DEMO-P-001) */
export const DEMO_PATIENT = demoPatients[0]!;
