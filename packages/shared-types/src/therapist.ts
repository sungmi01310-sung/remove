import type { AssignmentStatus } from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';

export interface TherapistSummary {
  id: Uuid;
  organizationId: Uuid;
  therapistCode: string;
  displayName: string;
  specialization: string | null;
}

/** 다른 응답에 포함되는 치료사 참조(표시 이름만) */
export interface TherapistRef {
  id: Uuid;
  displayName: string;
}

/** 담당 관계(STEP 06). 종료된 관계도 이력으로 반환한다. */
export interface CareAssignmentView {
  id: Uuid;
  patientId: Uuid;
  therapist: TherapistRef;
  status: AssignmentStatus;
  assignedAt: IsoDateTime;
  endedAt: IsoDateTime | null;
  /** 종료 사유 코드(REASSIGNED·ADMIN_ENDED·PATIENT_ARCHIVED 등) */
  endReason: string | null;
}

/** 담당 치료사 배정(ADMIN). patientId는 경로 파라미터로 받는다. */
export interface CreateCareAssignmentRequest {
  therapistId: Uuid;
  /** 담당자 변경: 지정한 기존 활성 배정을 같은 트랜잭션에서 종료(REASSIGNED) */
  replaceAssignmentId?: Uuid;
}
