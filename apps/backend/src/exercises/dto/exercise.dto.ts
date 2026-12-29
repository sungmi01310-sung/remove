import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { BODY_REGIONS, EXERCISE_ANALYSIS_TYPES, EXERCISE_CATEGORIES, EXERCISE_STATUSES, MAX_PAGE_LIMIT } from '@remove/shared-types';
import type { BodyRegion, ExerciseAnalysisType, ExerciseCategory, ExerciseStatus } from '@remove/shared-types';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value);

export class ListExercisesQuery {
  @ApiPropertyOptional({ description: '운동명·코드 검색어' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  keyword?: string;

  @ApiPropertyOptional({ enum: EXERCISE_CATEGORIES })
  @IsOptional()
  @IsIn(EXERCISE_CATEGORIES)
  category?: ExerciseCategory;

  @ApiPropertyOptional({ enum: BODY_REGIONS })
  @IsOptional()
  @IsIn(BODY_REGIONS)
  bodyRegion?: BodyRegion;

  @ApiPropertyOptional({ description: '준비물 검색어' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  equipment?: string;

  @ApiPropertyOptional({ enum: EXERCISE_STATUSES, description: '생략 시 보관(ARCHIVED) 제외' })
  @IsOptional()
  @IsIn(EXERCISE_STATUSES)
  status?: ExerciseStatus;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number;
}

class ExerciseContentFields {
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ maxLength: 4000, description: '수행 방법 안내' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(4000)
  instructions?: string | null;

  @ApiPropertyOptional({ maxLength: 2000, description: '주의사항' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(2000)
  precautions?: string | null;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(120)
  equipment?: string | null;

  @ApiPropertyOptional({ enum: EXERCISE_ANALYSIS_TYPES, description: '향후 AI 분석 방식(현재 분석 미연동)' })
  @IsOptional()
  @IsIn(EXERCISE_ANALYSIS_TYPES)
  analysisType?: ExerciseAnalysisType;
}

export class CreateExerciseDto extends ExerciseContentFields {
  @ApiProperty({ example: 'DEMO_SEATED_KNEE_EXTENSION', description: '대문자·숫자·밑줄, 기관 내 유일' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/)
  code!: string;

  @ApiProperty({ example: '[DEMO] 앉아서 무릎 펴기' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @ApiProperty({ enum: EXERCISE_CATEGORIES })
  @IsIn(EXERCISE_CATEGORIES)
  category!: ExerciseCategory;

  @ApiProperty({ enum: BODY_REGIONS })
  @IsIn(BODY_REGIONS)
  bodyRegion!: BodyRegion;
}

export class UpdateExerciseDto extends ExerciseContentFields {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional({ enum: EXERCISE_CATEGORIES })
  @IsOptional()
  @IsIn(EXERCISE_CATEGORIES)
  category?: ExerciseCategory;

  @ApiPropertyOptional({ enum: BODY_REGIONS })
  @IsOptional()
  @IsIn(BODY_REGIONS)
  bodyRegion?: BodyRegion;
}
