import type { AdminUserRecord, AuditLogRecord, ModelVersionRecord, OrganizationRecord } from "@/types/domain";
import { DEMO_ORG_ID, dayOffset, demoId } from "./constants";

/** 관리자 시연 데이터 — 임상 내용(측정값·상담 원문)은 포함하지 않는다. 이메일은 예약 도메인(example.test)만 사용. */
export const demoOrganizations: OrganizationRecord[] = [
  { id: DEMO_ORG_ID, name: "[DEMO] 리무브 시연 재활센터 A", isDemo: true, memberCount: 18, patientCount: 14, createdAt: "2026-10-01" },
  { id: demoId(1, 2), name: "[DEMO] 리무브 시연 재활센터 B", isDemo: true, memberCount: 3, patientCount: 1, createdAt: "2026-10-15" },
];

export const demoAdminUsers: AdminUserRecord[] = [
  { id: demoId(21, 1), displayName: "데모 관리자", email: "admin.demo@example.test", role: "ADMIN", status: "ACTIVE", organizationName: "[DEMO] 시연 재활센터 A", lastLoginAt: dayOffset(0, "08:02") },
  { id: demoId(21, 2), displayName: "데모 치료사 A1", email: "therapist.demo@example.test", role: "THERAPIST", status: "ACTIVE", organizationName: "[DEMO] 시연 재활센터 A", lastLoginAt: dayOffset(0, "08:55") },
  { id: demoId(21, 3), displayName: "데모 치료사 A2", email: "therapist02.demo@example.test", role: "THERAPIST", status: "ACTIVE", organizationName: "[DEMO] 시연 재활센터 A", lastLoginAt: dayOffset(-1, "17:40") },
  { id: demoId(21, 4), displayName: "데모 치료사 B1", email: "therapist.b.demo@example.test", role: "THERAPIST", status: "INACTIVE", organizationName: "[DEMO] 시연 재활센터 B", lastLoginAt: dayOffset(-30, "10:00") },
  { id: demoId(21, 5), displayName: "가상 환자 01", email: "patient01.demo@example.test", role: "PATIENT", status: "ACTIVE", organizationName: "[DEMO] 시연 재활센터 A", lastLoginAt: dayOffset(0, "08:05") },
  { id: demoId(21, 6), displayName: "가상 환자 02", email: "patient02.demo@example.test", role: "PATIENT", status: "ACTIVE", organizationName: "[DEMO] 시연 재활센터 A", lastLoginAt: dayOffset(-1, "20:11") },
  { id: demoId(21, 7), displayName: "가상 환자 03", email: "patient03.demo@example.test", role: "PATIENT", status: "SUSPENDED", organizationName: "[DEMO] 시연 재활센터 A", lastLoginAt: null },
];

/**
 * 모델 버전. evaluationCount=0 → '미평가'. 정확도·성능 수치는 실험 전이므로 표시하지 않는다.
 * 등록 예정 모델은 아직 프로젝트에 포함되지 않았다(planned).
 */
export const demoModels: ModelVersionRecord[] = [
  { id: demoId(22, 1), name: "MediaPipe Pose Landmarker", modelType: "POSE_ESTIMATION", version: "등록 예정", provider: "Google (Apache-2.0)", origin: "THIRD_PARTY_PRETRAINED", status: "EXPERIMENTAL", evaluationCount: 0, runtime: "브라우저 WASM (예정)", registeredAt: "2026-12-28", plannedStep: "STEP 08" },
  { id: demoId(22, 2), name: "운동 동작 분류 모델", modelType: "MOTION_CLASSIFICATION", version: "학습 전", provider: "RE:MOVE (자체 학습 예정)", origin: "SELF_TRAINED", status: "EXPERIMENTAL", evaluationCount: 0, runtime: "FastAPI · PyTorch (예정)", registeredAt: "2026-12-28", plannedStep: "STEP 11" },
  { id: demoId(22, 3), name: "Whisper 음성 인식", modelType: "SPEECH_RECOGNITION", version: "등록 예정", provider: "OpenAI (MIT)", origin: "THIRD_PARTY_PRETRAINED", status: "EXPERIMENTAL", evaluationCount: 0, runtime: "FastAPI (예정)", registeredAt: "2026-12-28", plannedStep: "STEP 14" },
  { id: demoId(22, 4), name: "SOAP 초안 생성 LLM", modelType: "LLM", version: "미선정", provider: "외부 API (미정)", origin: "EXTERNAL_API", status: "EXPERIMENTAL", evaluationCount: 0, runtime: "외부 API (예정)", registeredAt: "2026-12-28", plannedStep: "STEP 15" },
  { id: demoId(22, 5), name: "문서 임베딩 모델", modelType: "EMBEDDING", version: "multilingual-e5-small", provider: "intfloat", origin: "THIRD_PARTY_PRETRAINED", status: "EXPERIMENTAL", evaluationCount: 0, runtime: "FastAPI + pgvector", registeredAt: "2026-12-28", plannedStep: "STEP 16" },
];

export const demoAuditLogs: AuditLogRecord[] = [
  { id: demoId(23, 1), at: dayOffset(0, "09:21"), actor: "데모 치료사 A1", actorRole: "THERAPIST", action: "READ", resourceType: "Patient", resourceId: "DEMO-P-001", result: "SUCCESS" },
  { id: demoId(23, 2), at: dayOffset(0, "09:18"), actor: "데모 치료사 A1", actorRole: "THERAPIST", action: "UPDATE", resourceType: "TherapyNote", resourceId: "note-…0001", result: "SUCCESS" },
  { id: demoId(23, 3), at: dayOffset(0, "09:02"), actor: "데모 치료사 B1", actorRole: "THERAPIST", action: "ACCESS_DENIED", resourceType: "Patient", resourceId: "DEMO-P-003", result: "DENIED" },
  { id: demoId(23, 4), at: dayOffset(0, "08:55"), actor: "데모 치료사 A1", actorRole: "THERAPIST", action: "LOGIN", resourceType: "Session", resourceId: "—", result: "SUCCESS" },
  { id: demoId(23, 5), at: dayOffset(0, "08:40"), actor: "SYSTEM", actorRole: "SYSTEM", action: "CREATE", resourceType: "AIReport", resourceId: "report-…0001", result: "SUCCESS" },
  { id: demoId(23, 6), at: dayOffset(-1, "22:14"), actor: "가상 환자 05", actorRole: "PATIENT", action: "CONSENT_REVOKE", resourceType: "Consent", resourceId: "AUDIO_RECORDING", result: "SUCCESS" },
  { id: demoId(23, 7), at: dayOffset(-1, "18:30"), actor: "데모 관리자", actorRole: "ADMIN", action: "ROLE_CHANGE", resourceType: "Membership", resourceId: "user-…0004", result: "SUCCESS" },
  { id: demoId(23, 8), at: dayOffset(-1, "11:05"), actor: "unknown", actorRole: "SYSTEM", action: "LOGIN_FAILED", resourceType: "Session", resourceId: "—", result: "DENIED" },
];
