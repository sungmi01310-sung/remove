import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Equals, IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';

export class GenerateTherapyNoteDto {
  @ApiProperty({ description: '치료사가 확정(FINALIZED)한 전사본 ID — 미검토 전사본은 거부' })
  @IsUUID()
  transcriptId!: string;

  @ApiPropertyOptional({ description: '같은 확정 전사본으로 새 초안 버전을 다시 생성' })
  @IsOptional()
  @IsBoolean()
  regenerate?: boolean;
}

export class EditTherapyNoteDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  baseRevision!: number;

  @ApiProperty({ description: '{subjective, objective, assessment, plan} — 각 {status, items[{text, factIds, origin, needsReview}]}' })
  @IsObject()
  sections!: Record<string, unknown>;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ApproveTherapyNoteDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  baseRevision!: number;

  @ApiProperty({ description: '근거·확인 필요 항목을 검토했음(true 필수)', example: true })
  @Equals(true)
  evidenceReviewed!: true;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class RejectTherapyNoteDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  baseRevision!: number;

  @ApiProperty({ minLength: 1, maxLength: 300 })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason!: string;
}
