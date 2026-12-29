import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { EXERCISE_TARGET_TYPES } from '@remove/shared-types';
import type { ExerciseTargetType, IsoWeekday } from '@remove/shared-types';
import { IsDateOnly, Trim, TrimToNull } from '../../common/validation/decorators.js';

export const MAX_PLAN_EXERCISES = 30;

/** 계획 항목 목표값 — 치료사 입력값(시스템이 의학적 적정값을 정하지 않음). 범위는 DB CHECK와 동일. */
export class PlanTargetFields {
  @ApiPropertyOptional({ enum: EXERCISE_TARGET_TYPES, default: 'REPETITION' })
  @IsOptional()
  @IsIn(EXERCISE_TARGET_TYPES)
  targetType?: ExerciseTargetType;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  targetSets?: number | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  targetRepetitions?: number | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 7200, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7200)
  targetDurationSeconds?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 3600, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3600)
  restDurationSeconds?: number | null;

  @ApiPropertyOptional({ type: [Number], description: 'ISO 요일 1=월 … 7=일', example: [1, 3, 5] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  scheduleDays?: IsoWeekday[];

  @ApiPropertyOptional({ maxLength: 1000, nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(1000)
  therapistInstruction?: string | null;
}

export class PlanExerciseInputDto extends PlanTargetFields {
  @ApiPropertyOptional({ description: '기존 항목 유지 시 항목 ID(같은 운동 버전일 때만 유지, 다르면 새 항목)' })
  @IsOptional()
  @IsUUID()
  itemId?: string;

  @ApiProperty({ description: '발행(PUBLISHED)된 운동 버전 ID' })
  @IsUUID()
  exerciseVersionId!: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 999, description: '생략 시 배열 순서' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  orderIndex?: number;
}

export class CreateRehabPlanDto {
  @ApiProperty({ example: '데모 재활 프로그램 A' })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ example: '포트폴리오용 합성 재활 계획', nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ example: '2027-01-04', nullable: true })
  @IsOptional()
  @IsDateOnly()
  startDate?: string | null;

  @ApiPropertyOptional({ example: '2027-01-31', nullable: true })
  @IsOptional()
  @IsDateOnly()
  endDate?: string | null;

  @ApiPropertyOptional({ type: [PlanExerciseInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PLAN_EXERCISES)
  @ValidateNested({ each: true })
  @Type(() => PlanExerciseInputDto)
  exercises?: PlanExerciseInputDto[];

  @ApiPropertyOptional({ type: [String], description: '이 계획에 연결할 재활 목표 ID' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  goalIds?: string[];
}

export class RevisionFields {
  @ApiProperty({ description: '현재 revision(낙관적 동시성 제어). 다르면 409 REHAB_PLAN_VERSION_CONFLICT' })
  @IsInt()
  @Min(0)
  revision!: number;

  @ApiPropertyOptional({ maxLength: 500, description: 'ACTIVE/PAUSED 계획 변경 시 필수(새 버전 사유)' })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(500)
  changeReason?: string | null;
}

export class UpdateRehabPlanDto extends RevisionFields {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsDateOnly()
  startDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsDateOnly()
  endDate?: string | null;

  @ApiPropertyOptional({ type: [PlanExerciseInputDto], description: '전달하면 항목 전체를 이 구성으로 교체' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PLAN_EXERCISES)
  @ValidateNested({ each: true })
  @Type(() => PlanExerciseInputDto)
  exercises?: PlanExerciseInputDto[];
}

export class PlanTransitionDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  revision!: number;

  @ApiPropertyOptional({ maxLength: 500, description: '사유(감사 로그에는 저장하지 않고 버전 변경 사유에만 사용)' })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class AddPlanExerciseDto extends RevisionFields {
  @ApiProperty({ type: PlanExerciseInputDto })
  @ValidateNested()
  @Type(() => PlanExerciseInputDto)
  exercise!: PlanExerciseInputDto;
}

export class UpdatePlanExerciseDto extends RevisionFields {
  @ApiProperty({ type: PlanTargetFields })
  @ValidateNested()
  @Type(() => PlanTargetFields)
  changes!: PlanTargetFields;
}

export class RemovePlanExerciseQuery {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  revision!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(500)
  changeReason?: string | null;
}

export class ReorderPlanExercisesDto extends RevisionFields {
  @ApiProperty({ type: [String], description: '현재 항목 ID 전체를 원하는 순서로' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PLAN_EXERCISES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  itemIds!: string[];
}

export class CreatePlanFromTemplateDto {
  @ApiProperty()
  @IsUUID()
  templateId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateOnly()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateOnly()
  endDate?: string;
}
