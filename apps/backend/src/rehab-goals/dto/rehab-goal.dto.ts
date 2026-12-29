import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { RECORD_VISIBILITIES, REHAB_GOAL_STATUSES } from '@remove/shared-types';
import type { RecordVisibility, RehabGoalStatus } from '@remove/shared-types';
import { IsDateOnly, Trim, TrimToNull } from '../../common/validation/decorators.js';

export class CreateRehabGoalDto {
  @ApiProperty({ example: '[DEMO] 계단 10개를 쉬지 않고 오르기' })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ example: '2027-02-28', nullable: true })
  @IsOptional()
  @IsDateOnly()
  targetDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  rehabPlanId?: string | null;

  @ApiPropertyOptional({ enum: RECORD_VISIBILITIES, default: 'PATIENT_VISIBLE' })
  @IsOptional()
  @IsIn(RECORD_VISIBILITIES)
  visibility?: RecordVisibility;
}

export class UpdateRehabGoalDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  revision!: number;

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
  targetDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  rehabPlanId?: string | null;

  @ApiPropertyOptional({ enum: RECORD_VISIBILITIES })
  @IsOptional()
  @IsIn(RECORD_VISIBILITIES)
  visibility?: RecordVisibility;
}

export class UpdateRehabGoalStatusDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  revision!: number;

  @ApiProperty({ enum: REHAB_GOAL_STATUSES, description: '치료사 검토 결과로 변경(운동 횟수로 자동 판정하지 않음)' })
  @IsIn(REHAB_GOAL_STATUSES)
  status!: RehabGoalStatus;
}
