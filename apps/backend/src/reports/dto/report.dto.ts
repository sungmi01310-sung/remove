import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ANALYTICS_PERIODS, type AnalyticsPeriodKey, type CreateReportRequest, REPORT_KINDS, REPORT_REVIEW_DECISIONS, REPORT_SECTIONS, type ReportKind, type ReportReviewDecision, type ReportSectionKey } from '@remove/shared-types';
import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HASH = /^[0-9a-f]{64}$/;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.normalize('NFC').trim() : value);

/** 기관은 받지 않는다(로그인 정보에서 정한다). 정의하지 않은 항목은 400이다. */
export class CreateReportDto implements CreateReportRequest {
  @ApiProperty({ description: '화면이 만든 요청 ID. 같은 값으로 다시 보내면 이미 만든 리포트를 돌려준다' })
  @IsUUID()
  clientRequestId!: string;

  @ApiProperty()
  @IsUUID()
  patientId!: string;

  @ApiProperty({ enum: REPORT_KINDS })
  @IsIn(REPORT_KINDS)
  kind!: ReportKind;

  @ApiProperty({ enum: ANALYTICS_PERIODS })
  @IsIn(ANALYTICS_PERIODS)
  period!: AnalyticsPeriodKey;

  @ApiPropertyOptional({ description: 'CUSTOM일 때 첫날(YYYY-MM-DD)' })
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional({ description: 'CUSTOM일 때 마지막 날(포함)' })
  @IsOptional()
  @Matches(DAY)
  to?: string;

  @ApiPropertyOptional({ enum: REPORT_SECTIONS, isArray: true, description: '종합 리포트·상담 준비 요약·기간 요약에서만 고를 수 있다' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(REPORT_SECTIONS, { each: true })
  sections?: ReportSectionKey[];

  @ApiPropertyOptional({ default: false, description: '이미 승인된 Copilot 정리를 함께 싣는다. 모델을 새로 부르지 않는다' })
  @IsOptional()
  @IsBoolean()
  includeAiOverview?: boolean;

  @ApiPropertyOptional({ maxLength: 2000, description: '치료사 의견' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class ListReportsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @ApiPropertyOptional({ enum: REPORT_KINDS })
  @IsOptional()
  @IsIn(REPORT_KINDS)
  kind?: ReportKind;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class SubmitReportDto {
  @ApiProperty({ description: '화면에서 본 내용의 해시' })
  @Matches(HASH)
  contentHash!: string;
}

export class UpdateReportCommentDto extends SubmitReportDto {
  @ApiProperty({ maxLength: 2000 })
  @Transform(trimmed)
  @IsString()
  @MaxLength(2000)
  comment!: string;
}

export class ReviewReportDto extends SubmitReportDto {
  @ApiProperty({ enum: REPORT_REVIEW_DECISIONS })
  @IsIn(REPORT_REVIEW_DECISIONS)
  decision!: ReportReviewDecision;

  @ApiProperty()
  @Matches(HASH)
  snapshotHash!: string;

  @ApiPropertyOptional({ maxLength: 1000, description: '수정 요청·반려에는 필요하다' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class PublishReportDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}
