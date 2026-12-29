import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { MAX_PAGE_LIMIT, PERFORMANCE_STATUSES } from '@remove/shared-types';
import type { PerformanceStatus } from '@remove/shared-types';
import { IsClientRequestId, IsDateOnly, TrimToNull } from '../../common/validation/decorators.js';

/** source(AI/MANUAL)·patientId·분석 점수 필드는 받지 않는다(forbidNonWhitelisted → 400). */
export class StartExerciseSessionDto {
  @ApiProperty()
  @IsUUID()
  exerciseScheduleId!: string;

  @ApiProperty({ description: '클라이언트가 생성한 멱등성 키(재전송 시 같은 세션 반환)', example: 'b6a7c1d2-5e8f-4a3b-9c1d-2e3f4a5b6c7d' })
  @IsClientRequestId()
  clientRequestId!: string;
}

export class RecordPerformanceDto {
  @ApiProperty()
  @IsUUID()
  rehabPlanItemId!: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 50, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  completedSets?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 1000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  completedRepetitions?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 7200, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(7200)
  durationSeconds?: number | null;

  @ApiProperty({ enum: PERFORMANCE_STATUSES })
  @IsIn(PERFORMANCE_STATUSES)
  completionStatus!: PerformanceStatus;

  @ApiProperty()
  @IsClientRequestId()
  clientRequestId!: string;
}

export class AbortSessionDto {
  @ApiPropertyOptional({ maxLength: 300, description: '선택적 중단 사유' })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(300)
  reason?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 10, description: '선택적 불편감(자기보고 0~10)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  discomfortScore?: number | null;

  @ApiPropertyOptional({ description: '담당 치료사 확인 요청' })
  @IsOptional()
  @IsBoolean()
  requestsTherapistReview?: boolean;

  @ApiProperty()
  @IsClientRequestId()
  clientRequestId!: string;
}

export class SessionListQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateOnly()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateOnly()
  to?: string;

  @ApiPropertyOptional({ default: 20, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number;
}
