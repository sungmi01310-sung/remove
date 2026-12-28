import type { MeasurementUnit, MetricStatus, MotionSessionStatus, RepetitionQuality } from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';
import type { AnalysisConfig } from './rehabilitation.js';

export interface CreateMotionSessionRequest {
  rehabPlanItemId: Uuid;
  /** 클라이언트 생성 UUID. 재연결·재전송 시 동일 값으로 중복 생성 방지 */
  idempotencyKey: string;
}

export interface MotionRepetitionView {
  repetitionIndex: number;
  startOffsetMs: number;
  endOffsetMs: number;
  observedMinAngle: number | null;
  observedMaxAngle: number | null;
  similarityScore: number | null;
  confidence: number | null;
  qualityStatus: RepetitionQuality;
}

export interface MotionMetricView {
  metricCode: string;
  value: number | null;
  unit: MeasurementUnit;
  status: MetricStatus;
  confidence: number | null;
}

export interface CompleteMotionSessionRequest {
  endedAt: IsoDateTime;
  durationMs: number;
  detectedRepetitions: number | null;
  validFrameCount: number;
  totalFrameCount: number;
  algorithmVersion: string;
  repetitions: MotionRepetitionView[];
  metrics: MotionMetricView[];
}

export interface MotionSessionView {
  id: Uuid;
  patientId: Uuid;
  rehabPlanItemId: Uuid | null;
  exerciseTemplateId: Uuid;
  status: MotionSessionStatus;
  startedAt: IsoDateTime | null;
  endedAt: IsoDateTime | null;
  durationMs: number | null;
  detectedRepetitions: number | null;
  targetRepetitionsSnapshot: number | null;
  validFrameCount: number | null;
  totalFrameCount: number | null;
  algorithmVersion: string | null;
  analysisConfigSnapshot: AnalysisConfig;
  repetitions: MotionRepetitionView[];
  metrics: MotionMetricView[];
}
