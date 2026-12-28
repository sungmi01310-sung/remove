import type { ConsultationRecord, TranscriptSegmentView } from "@/types/domain";
import { dayOffset, demoId, origin } from "./constants";
import { DEMO_PATIENT, demoPatients } from "./patients";
import { DEMO_THERAPIST } from "./therapists";

/**
 * 상담 원문 — 시연용으로 작성한 가상 대화(origin=SYNTHETIC). 실제 음성 인식 결과가 아니다.
 * 화자 정보는 '확인된 경우에만' 표시하는 규칙을 보여 주기 위해 일부 세그먼트는 null로 둔다.
 */
const lines: Array<[speaker: string | null, start: number, end: number, text: string]> = [
  ["치료사", 0, 6200, "지난주 운동 기록을 같이 보면서 이야기해 볼게요. 팔꿈치 굽히기는 주 다섯 번 중 네 번 하셨네요."],
  ["환자", 6400, 13800, "네, 금요일에는 저녁 약속이 있어서 못 했어요. 나머지 날은 저녁 먹고 했습니다."],
  ["치료사", 14000, 19500, "운동하실 때 불편하거나 아픈 곳은 없으셨어요?"],
  ["환자", 19700, 28900, "처음 두세 번은 팔꿈치 안쪽이 약간 뻐근했는데, 하다 보면 괜찮아졌어요. 통증 점수로 치면 2점 정도요."],
  [null, 29100, 33600, "(잠시 기록 화면 확인)"],
  ["치료사", 33800, 42500, "기록상으로는 굽힌 각도가 지난달보다 조금 더 깊어졌어요. 세 번째 세트에서 횟수가 줄어드는 날이 있었고요."],
  ["환자", 42700, 49800, "세 번째 세트는 팔이 좀 무거워서 천천히 했어요."],
  ["치료사", 50000, 61200, "좋습니다. 이번 주는 횟수는 그대로 두고, 세트 사이 쉬는 시간을 30초에서 45초로 늘려 볼게요."],
  ["환자", 61400, 65200, "알겠습니다. 쉬는 시간이 화면에 표시되나요?"],
  ["치료사", 65400, 73800, "네, 운동 화면에서 세트가 끝나면 휴식 타이머가 나와요. 다음 상담은 2주 뒤로 잡겠습니다."],
];

const segments = (consultationN: number): TranscriptSegmentView[] =>
  lines.map(([speaker, start, end, text], i) => ({
    id: demoId(12, consultationN * 100 + i + 1),
    segmentIndex: i,
    startOffsetMs: start,
    endOffsetMs: end,
    text,
    speakerLabel: speaker,
    confidence: speaker ? 0.9 : null,
    origin: "SYNTHETIC",
  }));

const p = (n: number) => demoPatients[n - 1]!;

export const demoConsultations: ConsultationRecord[] = [
  {
    id: demoId(11, 1), sessionCode: "CS-DEMO-0001", patientId: DEMO_PATIENT.id, patientCode: DEMO_PATIENT.patientCode, patientName: DEMO_PATIENT.displayName,
    therapistName: DEMO_THERAPIST.displayName, scheduledAt: dayOffset(-3, "15:00"), startedAt: dayOffset(-3, "15:02"), durationMs: 74000,
    status: "COMPLETED", sttStatus: "COMPLETED", noteStatus: "DRAFT", audioConsent: true, segments: segments(1), origin: origin("mocks/consultations.ts"),
  },
  {
    id: demoId(11, 2), sessionCode: "CS-DEMO-0002", patientId: p(2).id, patientCode: p(2).patientCode, patientName: p(2).displayName,
    therapistName: DEMO_THERAPIST.displayName, scheduledAt: dayOffset(-5, "11:00"), startedAt: dayOffset(-5, "11:03"), durationMs: 512000,
    status: "COMPLETED", sttStatus: "COMPLETED", noteStatus: "APPROVED", audioConsent: true, segments: [], origin: origin("mocks/consultations.ts"),
  },
  {
    id: demoId(11, 3), sessionCode: "CS-DEMO-0003", patientId: p(5).id, patientCode: p(5).patientCode, patientName: p(5).displayName,
    therapistName: DEMO_THERAPIST.displayName, scheduledAt: dayOffset(-1, "16:30"), startedAt: dayOffset(-1, "16:31"), durationMs: 403000,
    status: "COMPLETED", sttStatus: "FAILED", noteStatus: null, audioConsent: true, segments: [], origin: origin("mocks/consultations.ts"),
  },
  {
    id: demoId(11, 4), sessionCode: "CS-DEMO-0004", patientId: p(7).id, patientCode: p(7).patientCode, patientName: p(7).displayName,
    therapistName: DEMO_THERAPIST.displayName, scheduledAt: dayOffset(0, "14:00"), startedAt: null, durationMs: null,
    status: "SCHEDULED", sttStatus: "PENDING", noteStatus: null, audioConsent: true, segments: [], origin: origin("mocks/consultations.ts"),
  },
  {
    id: demoId(11, 5), sessionCode: "CS-DEMO-0005", patientId: p(8).id, patientCode: p(8).patientCode, patientName: p(8).displayName,
    therapistName: DEMO_THERAPIST.displayName, scheduledAt: dayOffset(1, "10:30"), startedAt: null, durationMs: null,
    status: "SCHEDULED", sttStatus: "PENDING", noteStatus: null, audioConsent: false, segments: [], origin: origin("mocks/consultations.ts"),
  },
];
