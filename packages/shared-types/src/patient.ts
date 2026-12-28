import type { IsoDateTime, Uuid } from './common.js';

/**
 * 환자 API DTO. 실명·주민번호·주소·연락처 필드는 존재하지 않는다(수집하지 않음).
 * therapistMemo 같은 치료사 전용 필드는 PATIENT 역할 응답에서 제외한다(STEP 06 구현).
 */
export interface PatientSummary {
  id: Uuid;
  organizationId: Uuid;
  patientCode: string;
  displayName: string;
  birthYear: number | null;
}

export interface PatientListItem extends PatientSummary {
  lastSessionAt: IsoDateTime | null;
  /** 이번 주 완료 세션 / 계획 세션 (계획 없으면 null) */
  weeklyAdherence: number | null;
  pendingReviewCount: number;
}

export interface CreatePatientRequest {
  displayName: string;
  patientCode?: string;
  birthYear?: number | null;
}

export type UpdatePatientRequest = Partial<CreatePatientRequest>;

/** ADMIN용 메타데이터 뷰 — 임상 정보 없음 */
export interface PatientAdminView {
  id: Uuid;
  patientCode: string;
  displayName: string;
  activeAssignmentCount: number;
}
