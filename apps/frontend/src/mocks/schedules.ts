import type { FeedbackItem, NotificationItem, ScheduleItem } from "@/types/domain";
import { dayOffset, demoId } from "./constants";
import { DEMO_PATIENT, demoPatients } from "./patients";
import { DEMO_THERAPIST } from "./therapists";

const p = (n: number) => demoPatients[n - 1]!;
const s = (n: number, patient: (typeof demoPatients)[number], kind: ScheduleItem["kind"], title: string, days: number, time: string, status: ScheduleItem["status"], durationMin: number): ScheduleItem => ({
  id: demoId(17, n), patientId: patient.id, patientName: patient.displayName, kind, title, scheduledAt: dayOffset(days, time), status, durationMin,
});

export const demoSchedules: ScheduleItem[] = [
  s(1, DEMO_PATIENT, "EXERCISE", "팔꿈치 굽힘 동작 3세트", 0, "08:00", "COMPLETED", 10),
  s(2, DEMO_PATIENT, "EXERCISE", "어깨 옆으로 들기 2세트", 0, "19:30", "SCHEDULED", 8),
  s(3, DEMO_PATIENT, "EXERCISE", "한 발 서기 3회", 0, "19:40", "SCHEDULED", 5),
  s(4, DEMO_PATIENT, "ASSESSMENT", "정면 자세 재측정", 2, "10:00", "SCHEDULED", 15),
  s(5, DEMO_PATIENT, "CONSULTATION", "치료사 상담 (화상)", 8, "15:00", "SCHEDULED", 20),
  s(6, DEMO_PATIENT, "EXERCISE", "어깨 옆으로 들기 2세트", -4, "19:30", "MISSED", 8),
  s(7, p(7), "CONSULTATION", "정기 상담", 0, "14:00", "SCHEDULED", 30),
  s(8, p(8), "CONSULTATION", "계획 조정 상담", 1, "10:30", "SCHEDULED", 30),
  s(9, p(9), "ASSESSMENT", "초기 측정", 0, "11:00", "SCHEDULED", 40),
  s(10, p(14), "ASSESSMENT", "초기 측정", 1, "16:00", "SCHEDULED", 40),
  s(11, p(3), "ASSESSMENT", "보행 촬영", 0, "16:30", "SCHEDULED", 20),
  s(12, p(12), "CONSULTATION", "계획 확정 상담", 2, "13:00", "SCHEDULED", 30),
];

export const demoFeedback: FeedbackItem[] = [
  { id: demoId(18, 1), patientId: DEMO_PATIENT.id, therapistName: DEMO_THERAPIST.displayName, createdAt: dayOffset(-1, "09:12"), relatedSessionId: demoId(8, 2), body: "어제 기록 확인했어요. 세트 사이에 45초씩 쉬고 세 번째 세트도 천천히 해 보세요. 뻐근함이 3점 이상이면 기록에 남겨 주세요." },
  { id: demoId(18, 2), patientId: DEMO_PATIENT.id, therapistName: DEMO_THERAPIST.displayName, createdAt: dayOffset(-6, "10:02"), relatedSessionId: null, body: "카메라를 허리 높이에 두면 팔 전체가 화면에 들어와 기록이 더 정확해집니다." },
];

export const demoNotifications: NotificationItem[] = [
  { id: demoId(19, 1), type: "THERAPIST_FEEDBACK", title: "치료사 피드백이 도착했습니다", body: "데모 치료사 A1님이 어제 운동 기록에 피드백을 남겼습니다.", createdAt: dayOffset(-1, "09:12"), read: false, href: "/patient" },
  { id: demoId(19, 2), type: "EXERCISE_REMINDER", title: "오늘 저녁 운동 2개가 남아 있습니다", body: "어깨 옆으로 들기, 한 발 서기", createdAt: dayOffset(0, "08:30"), read: false, href: "/patient/exercises" },
  { id: demoId(19, 3), type: "REPORT_READY", title: "12월 리포트가 검토 중입니다", body: "치료사 검토가 끝나면 확인할 수 있습니다.", createdAt: dayOffset(0, "08:41"), read: true, href: "/patient/reports" },
  { id: demoId(19, 4), type: "SYSTEM", title: "세션 1건의 횟수가 확정되지 않았습니다", body: "12/26 세션은 화면 인식 품질이 낮아 횟수를 저장하지 않았습니다.", createdAt: dayOffset(-2, "20:10"), read: true, href: "/patient/history" },
];
