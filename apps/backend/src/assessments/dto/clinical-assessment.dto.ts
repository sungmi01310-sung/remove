import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { CLINICAL_ASSESSMENT_TYPES, RECORD_VISIBILITIES } from '@remove/shared-types';
import type { ClinicalAssessmentType, RecordVisibility } from '@remove/shared-types';
import { IsDateOnly, TrimToNull } from '../../common/validation/decorators.js';

class AssessmentContentFields {
  @ApiPropertyOptional({ maxLength: 2000, description: '환자 자기보고 내용(환자가 말한 불편·증상을 치료사가 기록)', nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(2000)
  patientReportedComplaint?: string | null;

  @ApiPropertyOptional({ maxLength: 4000, description: '치료사 관찰 내용(AI 추론 아님)', nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(4000)
  observedMovement?: string | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(2000)
  functionalGoal?: string | null;

  @ApiPropertyOptional({ maxLength: 4000, description: '치료사 내부 메모 — 환자·관리자에게 반환하지 않음', nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(4000)
  therapistNote?: string | null;

  @ApiPropertyOptional({ enum: RECORD_VISIBILITIES, default: 'INTERNAL', description: 'PATIENT_VISIBLE이어도 내부 메모는 제외' })
  @IsOptional()
  @IsIn(RECORD_VISIBILITIES)
  visibility?: RecordVisibility;
}

export class CreateClinicalAssessmentDto extends AssessmentContentFields {
  @ApiProperty({ enum: CLINICAL_ASSESSMENT_TYPES })
  @IsIn(CLINICAL_ASSESSMENT_TYPES)
  assessmentType!: ClinicalAssessmentType;

  @ApiProperty({ example: '2027-01-04' })
  @IsDateOnly()
  assessedAt!: string;
}

export class UpdateClinicalAssessmentDto extends AssessmentContentFields {
  @ApiProperty()
  @IsInt()
  @Min(0)
  revision!: number;

  @ApiPropertyOptional({ enum: CLINICAL_ASSESSMENT_TYPES })
  @IsOptional()
  @IsIn(CLINICAL_ASSESSMENT_TYPES)
  assessmentType?: ClinicalAssessmentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateOnly()
  assessedAt?: string;
}

export class RevisionOnlyDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  revision!: number;
}
