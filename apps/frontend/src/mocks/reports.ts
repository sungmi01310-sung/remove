import type { ReportDetail } from "@/types/domain";
import { dayOffset, demoId, origin } from "./constants";
import { demoMotionSessions } from "./motion-sessions";
import { DEMO_PATIENT, demoPatients } from "./patients";

/**
 * 분석 리포트 — 측정값의 변화만 기록하고, 의학적 개선 여부를 판정하지 않는다.
 * PDF 생성(STEP 19)과 AI 요약(REPORT_GENERATION)은 미연결이다.
 */
export const demoReports: ReportDetail[] = [
  {
    id: demoId(14, 1), patientId: DEMO_PATIENT.id, reportType: "COMPREHENSIVE", title: "12월 재활 기록 종합 리포트",
    summary: "측정 기간 동안 기록된 자세 측정 2회, 운동 세션 7회, 상담 1회를 정리했습니다.",
    status: "PENDING_REVIEW", approvedAt: null, createdAt: dayOffset(0, "08:40"),
    patientCode: DEMO_PATIENT.patientCode, patientName: DEMO_PATIENT.displayName, periodStart: "2026-11-23", periodEnd: "2026-12-28",
    conditions: ["자세 측정: 정면 촬영, 전신 노출, 1280×720", "운동 세션: 측면 촬영, 오른쪽 팔꿈치 추적", "유효 프레임 비율 60% 미만 세션은 집계에서 제외"],
    therapistFeedback: "세트 간 휴식을 늘린 뒤 3세트 수행 기록을 다음 리포트에서 비교합니다.",
    consultationSummary: "12/25 상담: 주 4회 수행, 운동 초반 뻐근함(본인 표현 2점) 보고. 휴식 시간 45초로 조정.",
    modelVersions: [
      { component: "자세 랜드마크", name: "MediaPipe Pose (예정)", version: "미연결 — STEP 08", kind: "MODEL" },
      { component: "반복 횟수 계산", name: "demo-rep-counter", version: "0.0 (시연용)", kind: "ALGORITHM" },
      { component: "자세 지표 계산", name: "demo-posture-geometry", version: "0.0 (시연용)", kind: "ALGORITHM" },
      { component: "상담 요약", name: "LLM (예정)", version: "미연결 — STEP 15", kind: "MODEL" },
    ],
    postureComparison: [
      { metricCode: "SHOULDER_TILT", label: "어깨 기울기", unit: "deg", before: 3.1, after: 1.6 },
      { metricCode: "PELVIS_TILT", label: "골반 기울기", unit: "deg", before: 1.2, after: 0.7 },
      { metricCode: "LEFT_ELBOW_ANGLE", label: "왼쪽 팔꿈치", unit: "deg", before: 169.5, after: 171.2 },
      { metricCode: "RIGHT_ELBOW_ANGLE", label: "오른쪽 팔꿈치", unit: "deg", before: 163.9, after: 168.4 },
      { metricCode: "LEFT_KNEE_ANGLE", label: "왼쪽 무릎", unit: "deg", before: 175.4, after: 176.1 },
      { metricCode: "RIGHT_KNEE_ANGLE", label: "오른쪽 무릎", unit: "deg", before: 174.2, after: 175.3 },
    ],
    weeklySessions: [
      { week: "11/23주", completed: 3, planned: 3, repetitions: 72 },
      { week: "11/30주", completed: 2, planned: 3, repetitions: 46 },
      { week: "12/07주", completed: 3, planned: 3, repetitions: 70 },
      { week: "12/14주", completed: 4, planned: 5, repetitions: 104 },
      { week: "12/21주", completed: 4, planned: 5, repetitions: 109 },
    ],
    qualityByWeek: [
      { week: "11/23주", validFrameRatio: 0.84 },
      { week: "11/30주", validFrameRatio: 0.79 },
      { week: "12/07주", validFrameRatio: 0.88 },
      { week: "12/14주", validFrameRatio: 0.9 },
      { week: "12/21주", validFrameRatio: 0.86 },
    ],
    sessionIds: demoMotionSessions.map((s) => s.id),
    gaitAssessmentIds: [],
    origin: origin("mocks/reports.ts"),
  },
  {
    id: demoId(14, 2), patientId: DEMO_PATIENT.id, reportType: "MOTION_PROGRESS", title: "11월 운동 수행 리포트", summary: "11월 운동 세션 기록 요약",
    status: "APPROVED", approvedAt: dayOffset(-27, "17:00"), createdAt: dayOffset(-28, "09:00"),
    patientCode: DEMO_PATIENT.patientCode, patientName: DEMO_PATIENT.displayName, periodStart: "2026-11-01", periodEnd: "2026-11-30",
    conditions: ["운동 세션: 측면 촬영"], therapistFeedback: "계획대로 진행 중입니다.", consultationSummary: null,
    modelVersions: [{ component: "반복 횟수 계산", name: "demo-rep-counter", version: "0.0 (시연용)", kind: "ALGORITHM" }],
    postureComparison: [], weeklySessions: [], qualityByWeek: [], sessionIds: [], gaitAssessmentIds: [], origin: origin("mocks/reports.ts"),
  },
  {
    id: demoId(14, 3), patientId: demoPatients[2]!.id, reportType: "GAIT", title: "보행 촬영 비교 리포트", summary: "보행 촬영 2회 비교",
    status: "DRAFT", approvedAt: null, createdAt: dayOffset(-2, "18:00"),
    patientCode: demoPatients[2]!.patientCode, patientName: demoPatients[2]!.displayName, periodStart: "2026-12-04", periodEnd: "2026-12-25",
    conditions: ["측면 촬영, 실내 평지 5m"], therapistFeedback: null, consultationSummary: null,
    modelVersions: [{ component: "보행 주기 계산", name: "demo-gait-cycle", version: "0.0 (시연용)", kind: "ALGORITHM" }],
    postureComparison: [], weeklySessions: [], qualityByWeek: [], sessionIds: [], gaitAssessmentIds: [demoId(10, 1), demoId(10, 2)], origin: origin("mocks/reports.ts"),
  },
];
