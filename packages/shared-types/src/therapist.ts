import type { AssignmentStatus } from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';

export interface TherapistSummary {
  id: Uuid;
  organizationId: Uuid;
  therapistCode: string;
  displayName: string;
  specialization: string | null;
}

export interface CareAssignmentView {
  id: Uuid;
  patientId: Uuid;
  therapistId: Uuid;
  status: AssignmentStatus;
  assignedAt: IsoDateTime;
  endedAt: IsoDateTime | null;
}

export interface CreateCareAssignmentRequest {
  patientId: Uuid;
  therapistId: Uuid;
}
