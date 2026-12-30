/**
 * STEP 08 Pose Estimation 공통 계약 (coordinate schema 1.0).
 *
 * - 관절 순서는 MediaPipe Pose Landmarker 공식 인덱스(0~32). Browser(@mediapipe/tasks-vision)와
 *   Python(mediapipe.tasks)이 같은 순서를 쓴다. contracts/pose-landmarks.json 과 TS·Python 테스트로 동기화 검증.
 * - LEFT/RIGHT는 화면 방향이 아니라 촬영 대상자의 해부학적 좌우다(미러링 때문에 이름을 바꾸지 않는다).
 * - 좌표 체계: normalized(이미지 기준 x·y, 모델의 상대 깊이 z) / world(모델이 추정한 3D, 엉덩이 중심 원점·미터 단위 추정값).
 *   두 배열은 단위가 다르므로 섞지 않는다. world 좌표는 실제 절대 거리·임상 측정값이 아니다.
 * - 프레임 저장 형식은 관절당 [x, y, z, visibility, presence]. SDK가 주지 않는 값은 null(임의 기본값 금지).
 */
import type { IsoDateTime, Uuid } from './common.js';

export const POSE_SCHEMA_VERSION = '1.0';
export const POSE_LANDMARK_COUNT = 33;

export const POSE_LANDMARK_NAMES = [
  'NOSE',
  'LEFT_EYE_INNER',
  'LEFT_EYE',
  'LEFT_EYE_OUTER',
  'RIGHT_EYE_INNER',
  'RIGHT_EYE',
  'RIGHT_EYE_OUTER',
  'LEFT_EAR',
  'RIGHT_EAR',
  'MOUTH_LEFT',
  'MOUTH_RIGHT',
  'LEFT_SHOULDER',
  'RIGHT_SHOULDER',
  'LEFT_ELBOW',
  'RIGHT_ELBOW',
  'LEFT_WRIST',
  'RIGHT_WRIST',
  'LEFT_PINKY',
  'RIGHT_PINKY',
  'LEFT_INDEX',
  'RIGHT_INDEX',
  'LEFT_THUMB',
  'RIGHT_THUMB',
  'LEFT_HIP',
  'RIGHT_HIP',
  'LEFT_KNEE',
  'RIGHT_KNEE',
  'LEFT_ANKLE',
  'RIGHT_ANKLE',
  'LEFT_HEEL',
  'RIGHT_HEEL',
  'LEFT_FOOT_INDEX',
  'RIGHT_FOOT_INDEX',
] as const;
export type PoseLandmarkName = (typeof POSE_LANDMARK_NAMES)[number];

/** MediaPipe 공식 PoseLandmarker.POSE_CONNECTIONS(@mediapipe/tasks-vision 1.5.0 번들과 동일, 35개) */
export const POSE_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10], [11, 12], [11, 13], [13, 15], [15, 17], [15, 19],
  [15, 21], [17, 19], [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20], [11, 23], [12, 24], [23, 24], [23, 25],
  [24, 26], [25, 27], [26, 28], [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32],
];

export const POSE_QUALITY_FLAGS = [
  'NO_POSE',
  'LOW_VISIBILITY',
  'MISSING_LANDMARKS',
  'OUT_OF_FRAME',
  'PARTIAL_BODY',
  'MULTIPLE_POSES_DETECTED',
  'INVALID_COORDINATES',
  'FRAME_GAP',
  'STALE_RESULT',
] as const;
export type PoseQualityFlag = (typeof POSE_QUALITY_FLAGS)[number];

export type PoseTrackingState = 'NO_POSE' | 'PARTIAL_TRACKING' | 'TRACKING';
export type PoseInferenceSource = 'CLIENT_MODEL' | 'SERVER_MODEL' | 'SYNTHETIC_TEST';
export const POSE_MODEL_VARIANTS = ['LITE', 'FULL', 'HEAVY'] as const;
export type PoseModelVariant = (typeof POSE_MODEL_VARIANTS)[number];
export type PoseDelegate = 'GPU' | 'CPU';
export type PoseExecutionPath = 'WORKER' | 'MAIN_THREAD';

/** 관절 하나: [x, y, z, visibility, presence] — visibility·presence는 SDK가 주지 않으면 null */
export type PoseLandmarkTuple = [number, number, number, number | null, number | null];

/** 기록되는 프레임 1개 (실제 추론한 프레임만. 누락 프레임을 만들어 채우지 않는다) */
export interface PoseFrameRecord {
  /** 추론 프레임 순번(기록 시작 기준 0부터, 추론하지 않은 프레임은 번호가 비어 FRAME_GAP으로 드러난다) */
  frameIndex: number;
  /** 기록 시작 기준 상대 시간(ms, performance.now 기반 단조 증가) */
  relativeTimeMs: number;
  /** 영상 프레임 미디어 시간(ms, requestVideoFrameCallback mediaTime) — 없으면 null */
  sourceMediaTimeMs: number | null;
  inferenceDurationMs: number;
  frameWidth: number;
  frameHeight: number;
  /** numPoses=1 설정이므로 0 또는 1 (복수 인물 미검증) */
  detectedPoseCount: number;
  /** 33개 normalized 좌표, 사람 미검출이면 null */
  normalized: PoseLandmarkTuple[] | null;
  /** 33개 world 좌표(모델 추정 3D), 미검출이면 null */
  world: PoseLandmarkTuple[] | null;
  qualityFlags: PoseQualityFlag[];
}

export interface LandmarkBatchRequest {
  schemaVersion: '1.0';
  /** 클라이언트 생성 UUID — 같은 배치 재전송 시 멱등 처리 */
  batchId: Uuid;
  /** 1부터 연속 */
  sequenceNumber: number;
  /** 카메라 변경 등으로 나뉜 기록 구간 번호(0부터) */
  segmentIndex: number;
  firstTimestampMs: number;
  lastTimestampMs: number;
  frameCount: number;
  frames: PoseFrameRecord[];
}

export interface LandmarkBatchAccepted {
  batchId: Uuid;
  sequenceNumber: number;
  frameCount: number;
  replayed: boolean;
  storedFrameCount: number;
}

export type PoseSessionStatus = 'STARTING' | 'RECORDING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';

export interface PoseModelDescriptor {
  /** 'mediapipe-pose-landmarker' */
  name: string;
  variant: PoseModelVariant;
  /** 모델 파일 버전(float16/1) */
  version: string;
  /** 실제 로드한 모델 파일 SHA-256 */
  checksum: string;
  /** @mediapipe/tasks-vision 버전 */
  sdkVersion: string;
  delegate: PoseDelegate;
  executionPath: PoseExecutionPath;
}

export interface CreatePoseSessionRequest {
  /** 클라이언트 생성 UUID — 재전송 시 같은 세션 반환 */
  clientRequestId: Uuid;
  /** 치료사가 담당 환자를 대상으로 기록할 때. 환자 본인은 생략(서버 AuthContext로 결정) */
  patientId?: Uuid;
  exerciseSessionId?: Uuid | null;
  captureMode: 'WEBCAM';
  model: PoseModelDescriptor;
  capture: { width: number; height: number; frameRate: number | null; mirrored: boolean };
  /** 목표 기록 FPS(저장 샘플링) */
  recordingFps: number;
  /** STEP 09 촬영 방향(사용자 선택). 생략 시 UNKNOWN. BACK은 보행 기록(walkingDirection 지정)에서만 */
  captureView?: 'FRONT' | 'BACK' | 'LEFT_SIDE' | 'RIGHT_SIDE' | 'UNKNOWN';
  /** 측면 촬영에서 대상자가 바라보는 영상 방향 */
  facingDirection?: 'IMAGE_LEFT' | 'IMAGE_RIGHT' | 'UNKNOWN';
  /** STEP 10 운동 동작 분석: 운동 버전(ExerciseTemplate)과 분석 측면 — 둘 다 주거나 둘 다 생략 */
  exerciseTemplateId?: Uuid | null;
  analyzedBodySide?: 'LEFT' | 'RIGHT' | null;
  /** STEP 12 보행 촬영 프로토콜(사용자 선택) — 둘 다 주거나 둘 다 생략. 운동 지정과 함께 쓸 수 없다 */
  walkingDirection?: 'IMAGE_LEFT_TO_RIGHT' | 'IMAGE_RIGHT_TO_LEFT' | 'TOWARDS_CAMERA' | 'AWAY_FROM_CAMERA' | 'UNKNOWN' | null;
  walkingMode?: 'OVERGROUND' | 'TREADMILL' | 'UNKNOWN' | null;
}

/** 클라이언트가 보고한 기술 성능 값(서버가 독립 검증한 값이 아님) */
export interface PoseClientStats {
  inferenceFrameCount: number;
  detectedFrameCount: number;
  droppedFrameCount: number;
  recordedFrameCount: number;
  averageInferenceFps: number;
  averageInferenceDurationMs: number;
  p95InferenceDurationMs: number;
  averageRenderFps: number;
  segmentCount: number;
}

export interface CompletePoseSessionRequest {
  lastSequenceNumber: number;
  clientStats: PoseClientStats;
}

export interface PoseSessionView {
  id: Uuid;
  patientId: Uuid;
  status: PoseSessionStatus;
  captureMode: 'WEBCAM';
  inferenceSource: PoseInferenceSource;
  model: PoseModelDescriptor;
  coordinateSchemaVersion: string;
  exerciseSessionId: Uuid | null;
  startedAt: IsoDateTime | null;
  endedAt: IsoDateTime | null;
  expiresAt: IsoDateTime | null;
  durationMs: number | null;
  storedBatchCount: number;
  storedFrameCount: number;
  detectedFrameCount: number;
  lastSequenceNumber: number;
  /** CLIENT_REPORTED: 브라우저가 보고한 값 */
  clientStats: (PoseClientStats & { provenance: 'CLIENT_REPORTED' }) | null;
  qualitySummary: Partial<Record<PoseQualityFlag, number>> | null;
  failureReason: string | null;
  createdAt: IsoDateTime;
  /** STEP 09 촬영 프로토콜(사용자 선택) */
  captureView: 'FRONT' | 'BACK' | 'LEFT_SIDE' | 'RIGHT_SIDE' | 'UNKNOWN';
  facingDirection: 'IMAGE_LEFT' | 'IMAGE_RIGHT' | 'UNKNOWN';
  captureProtocolVersion: string | null;
  /** STEP 10 운동 동작 분석 대상(선택) */
  exerciseTemplateId: Uuid | null;
  analyzedBodySide: 'LEFT' | 'RIGHT' | null;
  /** STEP 12 보행 촬영 프로토콜(보행 기록일 때만) */
  walkingDirection: 'IMAGE_LEFT_TO_RIGHT' | 'IMAGE_RIGHT_TO_LEFT' | 'TOWARDS_CAMERA' | 'AWAY_FROM_CAMERA' | 'UNKNOWN' | null;
  walkingMode: 'OVERGROUND' | 'TREADMILL' | 'UNKNOWN' | null;
}

/** 서버 모델(Python) 진단 추론 결과 — 허가된 테스트 이미지 전용 */
export interface ServerPoseResultView {
  id: Uuid;
  aiJobId: Uuid;
  source: 'SERVER_MODEL';
  modelName: string;
  modelVariant: PoseModelVariant;
  modelVersion: string;
  modelChecksum: string;
  sdkVersion: string;
  frameWidth: number;
  frameHeight: number;
  detectedPoseCount: number;
  normalized: PoseLandmarkTuple[] | null;
  world: PoseLandmarkTuple[] | null;
  qualityFlags: PoseQualityFlag[];
  inferenceDurationMs: number;
  createdAt: IsoDateTime;
}

/** 고정한 MediaPipe 모델 정보(scripts/pose-models.manifest.json과 일치 — 테스트로 확인). 서버는 이 목록에 없는 모델의 기록을 거부한다. */
export const POSE_MODEL_NAME = 'mediapipe-pose-landmarker';
export const POSE_MODEL_FILE_VERSION = 'float16/1';
export const POSE_SDK_VERSION = '1.5.0';
export const POSE_MODEL_SHA256: Record<PoseModelVariant, string> = {
  LITE: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  FULL: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
  HEAVY: '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b',
};
