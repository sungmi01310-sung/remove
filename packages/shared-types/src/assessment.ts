import type {
  AssessmentStatus,
  AssessmentType,
  BodySide,
  CaptureDirection,
  CoordinateSystem,
  MeasurementUnit,
  MetricStatus,
} from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';

/** Assessment.captureMetadata 구조 (docs/15 §3) */
export interface CaptureMetadata {
  imageWidth?: number;
  imageHeight?: number;
  frameRate?: number;
  coordinateSystem?: CoordinateSystem;
  deviceClass?: 'desktop' | 'mobile' | 'tablet' | 'unknown';
  browser?: string;
  validFrameRatio?: number;
  /** 시연용 가상 데이터면 true (실제 측정 아님) */
  synthetic?: boolean;
}

/** 측정값: 실패는 value=null + status=UNAVAILABLE (0으로 표현하지 않음) */
export interface AssessmentMetricView {
  metricCode: string;
  bodySide: BodySide;
  value: number | null;
  unit: MeasurementUnit;
  status: MetricStatus;
  confidence: number | null;
  sampleCount: number | null;
  measurementMethod: string;
}

export interface AssessmentView {
  id: Uuid;
  patientId: Uuid;
  therapistId: Uuid | null;
  assessmentType: AssessmentType;
  captureDirection: CaptureDirection | null;
  status: AssessmentStatus;
  capturedAt: IsoDateTime;
  completedAt: IsoDateTime | null;
  algorithmVersion: string | null;
  modelVersion: string | null;
  qualityScore: number | null;
  captureMetadata: CaptureMetadata | null;
  metrics: AssessmentMetricView[];
  /** 고정 면책 문구 */
  disclaimer: string;
}

export interface CreateAssessmentRequest {
  patientId: Uuid;
  assessmentType: AssessmentType;
  captureDirection?: CaptureDirection;
  capturedAt: IsoDateTime;
  captureMetadata?: CaptureMetadata;
}

/** 보행 결과 — 거리·속도·진단 필드 없음 */
export interface GaitResultView {
  assessmentId: Uuid;
  assessedStepCount: number | null;
  cadenceEstimate: number | null;
  averageCycleDurationMs: number | null;
  leftCycleDurationMs: number | null;
  rightCycleDurationMs: number | null;
  temporalAsymmetry: number | null;
  observedKneeAngleRange: number | null;
  qualityScore: number | null;
  algorithmVersion: string | null;
  limitations: string[];
}
