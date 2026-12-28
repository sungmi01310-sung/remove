import type { TherapyNoteRecord } from "@/types/domain";
import { dayOffset, demoId, origin } from "./constants";
import { demoConsultations } from "./consultations";
import { DEMO_PATIENT, demoPatients } from "./patients";
import { DEMO_THERAPIST } from "./therapists";

const seg = (consultationN: number, i: number) => demoId(12, consultationN * 100 + i);
const c1 = demoConsultations[0]!;

/**
 * 치료 일지. DRAFT는 'AI 초안' 표시를 시연하기 위한 미리 작성된 예시이며 실제 LLM 출력이 아니다.
 * 모든 SOAP 항목은 근거 세그먼트 ID를 가진다(docs/15 계약). source=MEASUREMENT는 코드가 삽입한 측정값.
 */
export const demoTherapyNotes: TherapyNoteRecord[] = [
  {
    id: demoId(13, 1), consultationId: c1.id, patientId: DEMO_PATIENT.id, therapistId: DEMO_THERAPIST.id, parentNoteId: null, version: 1, status: "DRAFT",
    subjective: { items: [
      { text: "주 5회 계획 중 4회 수행, 1회는 일정으로 미수행했다고 말함.", evidenceSegmentIds: [seg(1, 2)], source: "TRANSCRIPT" },
      { text: "운동 초반 2~3회 팔꿈치 안쪽 뻐근함, 본인 표현 통증 2점, 반복 중 감소.", evidenceSegmentIds: [seg(1, 4)], source: "TRANSCRIPT" },
      { text: "세 번째 세트에서 팔이 무겁게 느껴졌다고 함.", evidenceSegmentIds: [seg(1, 7)], source: "TRANSCRIPT" },
    ] },
    objective: { items: [
      { text: "최근 7일 팔꿈치 굽힘 세션 4회 완료, 1회 품질 미달로 횟수 미확정(시스템 기록).", evidenceSegmentIds: [seg(1, 6)], source: "MEASUREMENT" },
    ] },
    assessment: null,
    plan: { items: [
      { text: "반복 횟수 유지, 세트 간 휴식 30초 → 45초로 조정.", evidenceSegmentIds: [seg(1, 8)], source: "TRANSCRIPT" },
      { text: "2주 후 재상담.", evidenceSegmentIds: [seg(1, 10)], source: "TRANSCRIPT" },
    ] },
    validationWarnings: [{ section: "assessment", removedText: "근력 저하가 의심됨", reason: "원문 근거가 없는 평가 문장이 자동 제거되었습니다." }],
    promptVersion: "demo-soap-0.0", modelVersion: "미연결 (STEP 15)", approvedByUserId: null, approvedAt: null, aiGenerated: true,
    patientCode: DEMO_PATIENT.patientCode, patientName: DEMO_PATIENT.displayName, createdAt: dayOffset(-3, "15:20"),
    revisions: [{ version: 1, status: "DRAFT", actor: "AI 초안 (시연 예시)", at: dayOffset(-3, "15:20"), summary: "상담 원문 10개 구간에서 초안 생성" }],
    origin: origin("mocks/therapy-notes.ts"),
  },
  {
    id: demoId(13, 2), consultationId: demoConsultations[1]!.id, patientId: demoPatients[1]!.id, therapistId: DEMO_THERAPIST.id, parentNoteId: null, version: 2, status: "APPROVED",
    subjective: { items: [{ text: "계단 오를 때 무릎 앞쪽 뻐근함은 지난 상담보다 줄었다고 말함.", evidenceSegmentIds: [demoId(12, 201)], source: "TRANSCRIPT" }] },
    objective: { items: [{ text: "앉은 자세 무릎 펴기 3세트 × 12회 수행 기록.", evidenceSegmentIds: [demoId(12, 202)], source: "MEASUREMENT" }] },
    assessment: { items: [{ text: "치료사 작성: 계획대로 수행 중.", evidenceSegmentIds: [demoId(12, 203)], source: "TRANSCRIPT" }] },
    plan: { items: [{ text: "현재 계획 유지.", evidenceSegmentIds: [demoId(12, 204)], source: "TRANSCRIPT" }] },
    validationWarnings: null, promptVersion: "demo-soap-0.0", modelVersion: "미연결 (STEP 15)", approvedByUserId: DEMO_THERAPIST.id, approvedAt: dayOffset(-5, "12:10"), aiGenerated: true,
    patientCode: demoPatients[1]!.patientCode, patientName: demoPatients[1]!.displayName, createdAt: dayOffset(-5, "11:20"),
    revisions: [
      { version: 1, status: "DRAFT", actor: "AI 초안 (시연 예시)", at: dayOffset(-5, "11:20"), summary: "초안 생성" },
      { version: 2, status: "APPROVED", actor: DEMO_THERAPIST.displayName, at: dayOffset(-5, "12:10"), summary: "Assessment 직접 작성 후 승인" },
    ],
    origin: origin("mocks/therapy-notes.ts"),
  },
];
