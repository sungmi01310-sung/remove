import type { AnalysisConfig } from "@remove/shared-types";
import type { ExerciseTemplateRecord, RehabPlanRecord } from "@/types/domain";
import { DEMO_TODAY, dayOffset, demoId } from "./constants";
import { DEMO_PATIENT, demoPatients } from "./patients";
import { DEMO_THERAPIST } from "./therapists";

const cfg = (c: Omit<AnalysisConfig, "schemaVersion" | "demoOnly">): AnalysisConfig => ({ schemaVersion: "1", demoOnly: true, ...c });

/**
 * 운동 템플릿. analysisConfig 값은 화면 시연용이며 치료 기준이 아니다(demoOnly).
 * 목표 각도·횟수는 치료사가 입력하는 값이고 AI가 처방하지 않는다.
 */
export const demoExerciseTemplates: ExerciseTemplateRecord[] = [
  {
    id: demoId(5, 1), exerciseCode: "DEMO_ARM_MOTION", version: 1, name: "팔꿈치 굽힘 동작", description: "팔을 몸 옆에 붙인 채 팔꿈치를 천천히 굽혔다 폅니다.",
    category: "UPPER_BODY", analysisType: "REPETITION_COUNT", requiredLandmarks: [12, 14, 16],
    analysisConfig: cfg({ trackedJoints: [12, 14, 16], captureDirection: "SIDE", side: "RIGHT", direction: "DECREASING", startAngle: 160, targetAngle: 60, hysteresis: 10, minRepMs: 800 }),
    isDemo: true, isActive: true, cue: "어깨가 앞으로 나오지 않도록 팔꿈치를 몸통 옆에 둡니다.", illustration: "arm-curl", jointLabel: "오른쪽 팔꿈치",
  },
  {
    id: demoId(5, 2), exerciseCode: "DEMO_KNEE_MOTION", version: 1, name: "앉은 자세 무릎 펴기", description: "의자에 앉아 한쪽 무릎을 천천히 폈다가 내립니다.",
    category: "LOWER_BODY", analysisType: "REPETITION_COUNT", requiredLandmarks: [24, 26, 28],
    analysisConfig: cfg({ trackedJoints: [24, 26, 28], captureDirection: "SIDE", side: "RIGHT", direction: "INCREASING", startAngle: 95, targetAngle: 165, hysteresis: 10, minRepMs: 1000 }),
    isDemo: true, isActive: true, cue: "허리를 등받이에 붙이고 반동 없이 움직입니다.", illustration: "knee-extension", jointLabel: "오른쪽 무릎",
  },
  {
    id: demoId(5, 3), exerciseCode: "DEMO_SHOULDER_ABDUCTION", version: 1, name: "어깨 옆으로 들기", description: "양팔을 몸 옆에서 어깨 높이까지 천천히 들어 올립니다.",
    category: "UPPER_BODY", analysisType: "REPETITION_COUNT", requiredLandmarks: [11, 12, 13, 14, 23, 24],
    analysisConfig: cfg({ trackedJoints: [23, 11, 13], captureDirection: "FRONT", side: "BOTH", direction: "INCREASING", startAngle: 20, targetAngle: 85, hysteresis: 8, minRepMs: 1200 }),
    isDemo: true, isActive: true, cue: "어깨를 으쓱하지 않고 팔만 들어 올립니다.", illustration: "shoulder-abduction", jointLabel: "왼쪽 어깨",
  },
  {
    id: demoId(5, 4), exerciseCode: "DEMO_SINGLE_LEG_STAND", version: 1, name: "한 발 서기", description: "벽이나 의자를 가까이 두고 한 발로 섭니다.",
    category: "BALANCE", analysisType: "HOLD_DURATION", requiredLandmarks: [23, 24, 25, 26, 27, 28],
    analysisConfig: cfg({ trackedJoints: [23, 25, 27], captureDirection: "FRONT", side: "LEFT", minVisibility: 0.6 }),
    isDemo: true, isActive: true, cue: "안전을 위해 지지할 곳 가까이에서 수행합니다.", illustration: "single-leg-stand", jointLabel: "왼쪽 무릎",
  },
  {
    id: demoId(5, 5), exerciseCode: "DEMO_WALKING_SEQUENCE", version: 1, name: "보행 촬영 시퀀스", description: "카메라 옆을 지나 5m 정도 평소 속도로 걷습니다.",
    category: "MOBILITY", analysisType: "GAIT_SEQUENCE", requiredLandmarks: [23, 24, 25, 26, 27, 28, 29, 30, 31, 32],
    analysisConfig: cfg({ trackedJoints: [23, 25, 27, 24, 26, 28], captureDirection: "SIDE" }),
    isDemo: true, isActive: true, cue: "평소 신발을 신고, 바닥에 장애물이 없는지 확인합니다.", illustration: "walk", jointLabel: "양쪽 무릎",
  },
];

const tpl = (code: string) => demoExerciseTemplates.find((t) => t.exerciseCode === code)!;

const item = (planN: number, n: number, code: string, reps: number | null, sets: number | null, dur: number | null, instruction: string) => {
  const t = tpl(code);
  return {
    id: demoId(7, planN * 10 + n),
    exerciseTemplateId: t.id,
    sortOrder: n,
    targetRepetitions: reps,
    targetSets: sets,
    targetDurationSeconds: dur,
    therapistInstruction: instruction,
    analysisConfigSnapshot: t.analysisConfig,
  };
};

const p = (n: number) => demoPatients[n - 1]!;

export const demoRehabPlans: RehabPlanRecord[] = [
  {
    id: demoId(6, 1), patientId: DEMO_PATIENT.id, therapistId: DEMO_THERAPIST.id, parentPlanId: null,
    title: "상지 가동 범위 회복 프로그램 2단계", description: "1단계 기록을 바탕으로 반복 횟수를 조정한 계획입니다.",
    status: "ACTIVE", startDate: "2026-12-14", endDate: "2027-01-24", version: 2,
    items: [
      item(1, 1, "DEMO_ARM_MOTION", 10, 3, null, "통증이 느껴지면 각도를 줄이고 기록에 메모를 남겨 주세요."),
      item(1, 2, "DEMO_SHOULDER_ABDUCTION", 8, 2, null, "거울 없이 카메라 화면만 보고 진행합니다."),
      item(1, 3, "DEMO_SINGLE_LEG_STAND", null, 3, 20, "의자 등받이를 잡을 수 있는 위치에서 합니다."),
    ],
    updatedAt: dayOffset(-14, "11:00"),
    patientCode: DEMO_PATIENT.patientCode, patientName: DEMO_PATIENT.displayName, therapistName: DEMO_THERAPIST.displayName,
    weekdays: [1, 2, 3, 4, 5], therapistNote: "주 5회, 저녁 식사 후 진행을 권장합니다.",
  },
  {
    id: demoId(6, 2), patientId: p(2).id, therapistId: DEMO_THERAPIST.id, parentPlanId: null,
    title: "하지 근력 강화 기본 계획", description: null, status: "ACTIVE", startDate: "2026-11-30", endDate: "2027-01-10", version: 1,
    items: [item(2, 1, "DEMO_KNEE_MOTION", 12, 3, null, "의자 높이는 무릎이 90°가 되도록 맞춥니다."), item(2, 2, "DEMO_SINGLE_LEG_STAND", null, 2, 15, "")],
    updatedAt: dayOffset(-28), patientCode: p(2).patientCode, patientName: p(2).displayName, therapistName: DEMO_THERAPIST.displayName, weekdays: [1, 3, 5], therapistNote: null,
  },
  {
    id: demoId(6, 3), patientId: p(3).id, therapistId: DEMO_THERAPIST.id, parentPlanId: null,
    title: "보행 연습 및 촬영 계획", description: "주 1회 보행 영상 촬영 포함", status: "ACTIVE", startDate: "2026-11-20", endDate: "2027-02-01", version: 1,
    items: [item(3, 1, "DEMO_WALKING_SEQUENCE", null, 1, null, "매주 월요일 촬영"), item(3, 2, "DEMO_KNEE_MOTION", 10, 2, null, "")],
    updatedAt: dayOffset(-38), patientCode: p(3).patientCode, patientName: p(3).displayName, therapistName: DEMO_THERAPIST.displayName, weekdays: [1, 2, 4, 6], therapistNote: null,
  },
  {
    id: demoId(6, 4), patientId: p(12).id, therapistId: DEMO_THERAPIST.id, parentPlanId: null,
    title: "보행 연습 초안", description: "초기 측정 후 확정 예정", status: "DRAFT", startDate: "2027-01-04", endDate: "2027-02-14", version: 1,
    items: [item(4, 1, "DEMO_WALKING_SEQUENCE", null, 1, null, "")],
    updatedAt: dayOffset(-1), patientCode: p(12).patientCode, patientName: p(12).displayName, therapistName: DEMO_THERAPIST.displayName, weekdays: [2, 5], therapistNote: null,
  },
  {
    id: demoId(6, 5), patientId: DEMO_PATIENT.id, therapistId: DEMO_THERAPIST.id, parentPlanId: null,
    title: "상지 가동 범위 회복 프로그램 1단계", description: null, status: "SUPERSEDED", startDate: "2026-10-27", endDate: "2026-12-13", version: 1,
    items: [item(5, 1, "DEMO_ARM_MOTION", 8, 3, null, "")],
    updatedAt: dayOffset(-15), patientCode: DEMO_PATIENT.patientCode, patientName: DEMO_PATIENT.displayName, therapistName: DEMO_THERAPIST.displayName, weekdays: [1, 3, 5], therapistNote: null,
  },
];

export const DEMO_ACTIVE_PLAN = demoRehabPlans[0]!;
export const DEMO_PLAN_TODAY = DEMO_TODAY;
