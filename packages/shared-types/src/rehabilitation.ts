import type { ExerciseAnalysisType, ExerciseCategory, RehabPlanStatus } from './enums.js';
import type { IsoDate, IsoDateTime, Uuid } from './common.js';

/** 운동 분석 설정(치료사 입력). AI가 처방하지 않는다. */
export interface AnalysisConfig {
  schemaVersion: '1';
  trackedJoints: number[];
  captureDirection: 'FRONT' | 'SIDE';
  side?: 'LEFT' | 'RIGHT' | 'BOTH';
  direction?: 'INCREASING' | 'DECREASING';
  startAngle?: number;
  targetAngle?: number;
  hysteresis?: number;
  minRepMs?: number;
  minVisibility?: number;
  /** 시연용 설정값이면 true (치료 기준 아님) */
  demoOnly?: boolean;
}

export interface ExerciseTemplateView {
  id: Uuid;
  exerciseCode: string;
  version: number;
  name: string;
  description: string | null;
  category: ExerciseCategory;
  analysisType: ExerciseAnalysisType;
  requiredLandmarks: number[];
  analysisConfig: AnalysisConfig;
  isDemo: boolean;
  isActive: boolean;
}

export interface RehabPlanItemView {
  id: Uuid;
  exerciseTemplateId: Uuid;
  sortOrder: number;
  targetRepetitions: number | null;
  targetSets: number | null;
  targetDurationSeconds: number | null;
  therapistInstruction: string | null;
  analysisConfigSnapshot: AnalysisConfig;
}

export interface RehabPlanView {
  id: Uuid;
  patientId: Uuid;
  therapistId: Uuid;
  parentPlanId: Uuid | null;
  title: string;
  description: string | null;
  status: RehabPlanStatus;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  version: number;
  items: RehabPlanItemView[];
  updatedAt: IsoDateTime;
}

export interface CreateRehabPlanRequest {
  patientId: Uuid;
  title: string;
  description?: string;
  startDate?: IsoDate;
  endDate?: IsoDate;
  items: Array<{
    exerciseTemplateId: Uuid;
    sortOrder: number;
    targetRepetitions?: number | null;
    targetSets?: number | null;
    targetDurationSeconds?: number | null;
    therapistInstruction?: string | null;
  }>;
}

export interface UpdateRehabPlanRequest extends Partial<Omit<CreateRehabPlanRequest, 'patientId'>> {
  /** ACTIVE 계획 수정 시 필수 — 새 버전 생성 사유 */
  changeReason?: string;
}
