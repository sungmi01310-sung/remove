import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ANALYZED_BODY_SIDES, FACING_DIRECTIONS, GAIT_CAPTURE_VIEWS, MAX_PAGE_LIMIT, POSE_MODEL_VARIANTS, WALKING_DIRECTIONS, WALKING_MODES } from '@remove/shared-types';
import type { AnalyzedBodySide, FacingDirection, GaitCaptureView, PoseDelegate, PoseExecutionPath, PoseModelVariant, WalkingDirection, WalkingMode } from '@remove/shared-types';
import { IsClientRequestId } from '../../common/validation/decorators.js';

export class PoseModelDto {
  @ApiProperty({ example: 'mediapipe-pose-landmarker' })
  @IsString()
  @MaxLength(80)
  name!: string;

  @ApiProperty({ enum: POSE_MODEL_VARIANTS })
  @IsIn(POSE_MODEL_VARIANTS)
  variant!: PoseModelVariant;

  @ApiProperty({ example: 'float16/1' })
  @IsString()
  @MaxLength(40)
  version!: string;

  @ApiProperty({ description: '브라우저가 실제 로드·검증한 모델 파일 SHA-256 (서버가 알려진 값과 대조)' })
  @Matches(/^[0-9a-f]{64}$/)
  checksum!: string;

  @ApiProperty({ example: '1.5.0' })
  @IsString()
  @MaxLength(40)
  sdkVersion!: string;

  @ApiProperty({ enum: ['GPU', 'CPU'] })
  @IsIn(['GPU', 'CPU'])
  delegate!: PoseDelegate;

  @ApiProperty({ enum: ['WORKER', 'MAIN_THREAD'] })
  @IsIn(['WORKER', 'MAIN_THREAD'])
  executionPath!: PoseExecutionPath;
}

export class PoseCaptureDto {
  @ApiProperty() @IsInt() @Min(1) @Max(8192) width!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(8192) height!: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsNumber() @Min(0) @Max(240) frameRate!: number | null;
  @ApiProperty() @IsBoolean() mirrored!: boolean;
}

/** inferenceSource·patientId(환자 본인)·분석 점수는 받지 않는다. 출처는 서버가 CLIENT_MODEL로 고정한다. */
export class CreatePoseSessionDto {
  @ApiProperty({ description: '재전송 시 같은 세션 반환' })
  @IsClientRequestId()
  clientRequestId!: string;

  @ApiPropertyOptional({ description: '치료사가 담당 환자를 기록할 때만. 환자 본인은 생략(서버가 인증 정보로 결정)' })
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  exerciseSessionId?: string | null;

  @ApiProperty({ enum: ['WEBCAM'] })
  @IsIn(['WEBCAM'])
  captureMode!: 'WEBCAM';

  @ApiProperty({ type: PoseModelDto })
  @ValidateNested()
  @Type(() => PoseModelDto)
  model!: PoseModelDto;

  @ApiProperty({ type: PoseCaptureDto })
  @ValidateNested()
  @Type(() => PoseCaptureDto)
  capture!: PoseCaptureDto;

  @ApiProperty({ minimum: 1, maximum: 30 })
  @IsInt()
  @Min(1)
  @Max(30)
  recordingFps!: number;

  @ApiPropertyOptional({ enum: GAIT_CAPTURE_VIEWS, description: 'STEP 09 촬영 방향(사용자 선택). 생략하면 UNKNOWN — 서버가 FRONT/SIDE를 가정하지 않는다. BACK은 보행 기록에서만' })
  @IsOptional()
  @IsIn(GAIT_CAPTURE_VIEWS)
  captureView?: GaitCaptureView;

  @ApiPropertyOptional({ enum: FACING_DIRECTIONS, description: '측면 촬영에서 대상자가 바라보는 영상 방향(측면만)' })
  @IsOptional()
  @IsIn(FACING_DIRECTIONS)
  facingDirection?: FacingDirection;

  @ApiPropertyOptional({ nullable: true, description: 'STEP 10 운동 동작 분석: 운동 버전 ID(분석 정의가 있는 게시된 운동). analyzedBodySide와 함께' })
  @IsOptional()
  @IsUUID()
  exerciseTemplateId?: string | null;

  @ApiPropertyOptional({ enum: ANALYZED_BODY_SIDES, nullable: true, description: 'STEP 10 분석할 신체 측면(해부학적 왼쪽/오른쪽). 자동 추정하지 않는다' })
  @IsOptional()
  @IsIn(ANALYZED_BODY_SIDES)
  analyzedBodySide?: AnalyzedBodySide | null;

  @ApiPropertyOptional({ enum: WALKING_DIRECTIONS, nullable: true, description: 'STEP 12 보행 진행 방향(사용자 선택, 서버가 골반 이동으로 보조 검증). walkingMode와 함께' })
  @IsOptional()
  @IsIn(WALKING_DIRECTIONS)
  walkingDirection?: WalkingDirection | null;

  @ApiPropertyOptional({ enum: WALKING_MODES, nullable: true, description: 'STEP 12 보행 모드(MVP 분석 지원: OVERGROUND). walkingDirection과 함께' })
  @IsOptional()
  @IsIn(WALKING_MODES)
  walkingMode?: WalkingMode | null;
}

export class PoseClientStatsDto {
  @ApiProperty() @IsInt() @Min(0) @Max(10_000_000) inferenceFrameCount!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(10_000_000) detectedFrameCount!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(10_000_000) droppedFrameCount!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(10_000_000) recordedFrameCount!: number;
  @ApiProperty() @IsNumber() @Min(0) @Max(1000) averageInferenceFps!: number;
  @ApiProperty() @IsNumber() @Min(0) @Max(60_000) averageInferenceDurationMs!: number;
  @ApiProperty() @IsNumber() @Min(0) @Max(60_000) p95InferenceDurationMs!: number;
  @ApiProperty() @IsNumber() @Min(0) @Max(1000) averageRenderFps!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(1000) segmentCount!: number;
}

export class CompletePoseSessionDto {
  @ApiProperty({ description: '클라이언트가 전송한 마지막 배치 번호(서버 저장 값과 일치해야 완료)' })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  lastSequenceNumber!: number;

  @ApiProperty({ type: PoseClientStatsDto, description: '브라우저 보고 값(CLIENT_REPORTED)' })
  @ValidateNested()
  @Type(() => PoseClientStatsDto)
  clientStats!: PoseClientStatsDto;
}

export class CancelPoseSessionDto {
  @ApiPropertyOptional({ enum: ['USER_CANCELLED', 'CONSENT_REVOKED', 'CAMERA_ENDED', 'UPLOAD_FAILED', 'BUFFER_OVERFLOW', 'PAGE_CLOSED'] })
  @IsOptional()
  @IsIn(['USER_CANCELLED', 'CONSENT_REVOKED', 'CAMERA_ENDED', 'UPLOAD_FAILED', 'BUFFER_OVERFLOW', 'PAGE_CLOSED'])
  reason?: string;
}

export class PoseSessionListQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_PAGE_LIMIT, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number;
}
