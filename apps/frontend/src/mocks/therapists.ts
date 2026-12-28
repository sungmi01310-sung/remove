import type { TherapistRecord } from "@/types/domain";
import { DEMO_ORG_ID, demoId } from "./constants";

/** 시연 치료사 (Seed: 데모 치료사 A1/A2 + 픽스처 전용 A3) */
export const demoTherapists: TherapistRecord[] = [
  { id: demoId(2, 1), organizationId: DEMO_ORG_ID, therapistCode: "DEMO-TH-001", displayName: "데모 치료사 A1", specialization: "근골격계 재활", patientCount: 8 },
  { id: demoId(2, 2), organizationId: DEMO_ORG_ID, therapistCode: "DEMO-TH-002", displayName: "데모 치료사 A2", specialization: "신경계 재활", patientCount: 4 },
  { id: demoId(2, 3), organizationId: DEMO_ORG_ID, therapistCode: "DEMO-TH-003", displayName: "데모 치료사 A3", specialization: "스포츠 재활", patientCount: 2 },
];

/** 시연 로그인 치료사 */
export const DEMO_THERAPIST = demoTherapists[0]!;
