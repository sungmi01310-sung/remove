import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Max, Min, ValidateNested } from 'class-validator';
import { AI_JOB_TYPES } from '@remove/shared-types';
import type { AIJobType, CreateAnalysisJobRequest, CreatePipelineCheckRequest, SimulationMode } from '@remove/shared-types';

const SIMULATION_MODES = ['NONE', 'DELAY', 'TRANSIENT_ERROR', 'PERMANENT_ERROR'] as const;

export class SimulationDto {
  @ApiProperty({ enum: SIMULATION_MODES, description: '개발·테스트 전용 장애 시뮬레이션' })
  @IsIn(SIMULATION_MODES)
  mode!: SimulationMode;

  @ApiPropertyOptional({ minimum: 0, maximum: 120000, description: 'FastAPI에서 지연할 시간(ms)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120000)
  delayMs?: number;
}

export class CreatePipelineCheckDto implements CreatePipelineCheckRequest {
  @ApiPropertyOptional({
    description: '합성 좌표 [[x,y] 또는 [x,y,z], …] — 각 값 -10~10, 최대 64개. 실제 환자 Pose 데이터가 아니다. [[1,0],[0,0],[0,1]] → 90°',
    example: [
      [1, 0],
      [0, 0],
      [0, 1],
    ],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  points?: number[][];

  @ApiPropertyOptional({ description: 'READY 상태의 DIAGNOSTIC_TEST 파일 ID' })
  @IsOptional()
  @IsUUID()
  inputFileId?: string;

  @ApiPropertyOptional({ type: SimulationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SimulationDto)
  simulation?: SimulationDto;
}

/** STEP 08 서버 Pose 진단: 허가된 테스트 이미지(DIAGNOSTIC_TEST 파일)만. 환자 데이터·카메라 프레임이 아니다. */
export class CreatePoseEstimationDto {
  @ApiProperty({ description: 'READY 상태의 DIAGNOSTIC_TEST 이미지(JPEG·PNG) 파일 ID' })
  @IsUUID()
  inputFileId!: string;
}

const PATIENT_JOB_TYPES = AI_JOB_TYPES.filter((t) => t !== 'PIPELINE_CHECK' && t !== 'POSE_ESTIMATION');

export class CreateAnalysisJobDto implements CreateAnalysisJobRequest {
  @ApiProperty({ enum: PATIENT_JOB_TYPES })
  @IsIn(PATIENT_JOB_TYPES)
  analysisType!: Exclude<AIJobType, 'PIPELINE_CHECK' | 'POSE_ESTIMATION'>;

  @ApiProperty()
  @IsUUID()
  patientId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assessmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  motionSessionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  inputFileId?: string;

  @ApiPropertyOptional({ description: 'POSTURE_ANALYSIS: 같은 세션·같은 알고리즘 버전 결과가 있어도 새 작업 생성(이전 결과 보존)' })
  @IsOptional()
  @IsBoolean()
  reanalyze?: boolean;

  @ApiPropertyOptional({ description: 'MOTION_ANALYSIS: 비교할 기준 동작 ID. 생략하면 같은 정의·측면·촬영 방향의 사용 가능한 최신 기준(없으면 비교 없이 분석)' })
  @IsOptional()
  @IsUUID()
  referenceMotionId?: string;

  @ApiPropertyOptional({ description: 'MOTION_ANALYSIS(STEP 11): 운동이 지정되지 않은 세션을 치료사가 확인한 분류 결과의 운동·측면으로 분석' })
  @IsOptional()
  @IsUUID()
  classificationConfirmationId?: string;
}

export class ListAiJobsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
