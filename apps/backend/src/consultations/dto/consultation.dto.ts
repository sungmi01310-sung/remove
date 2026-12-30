import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, Equals, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AUDIO_UPLOAD_MIME_TYPES, REVISION_TYPES, SPEAKER_LABELS } from '@remove/shared-types';

export class CreateConsultationDto {
  @ApiPropertyOptional({ description: '상담 제목(선택). 환자 이름·연락처·질환명 등 민감 정보를 넣지 마세요', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;
}

export class CreateRecordingDto {
  @ApiProperty({ description: '상담 참여자 전원에게 녹음 사실을 알리고 동의를 확인했음(브라우저 마이크 권한과 별개). true여야 생성', example: true })
  @Equals(true)
  participantsConfirmed!: true;
}

export class RecordingUploadIntentDto {
  @ApiProperty({ enum: AUDIO_UPLOAD_MIME_TYPES })
  @IsIn(AUDIO_UPLOAD_MIME_TYPES as unknown as string[])
  mimeType!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @ApiProperty({ description: '파일 SHA-256(hex)' })
  @Matches(/^[0-9a-f]{64}$/)
  sha256!: string;

  @ApiPropertyOptional({ description: '브라우저가 측정한 녹음 길이(ms, 참고값 — 서버가 디코딩해 다시 측정)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(4 * 3600 * 1000)
  durationMs?: number;
}

export class RequestTranscriptionDto {
  @ApiPropertyOptional({ enum: ['ko', 'en', 'auto'], default: 'ko' })
  @IsOptional()
  @IsIn(['ko', 'en', 'auto'])
  language?: 'ko' | 'en' | 'auto';

  @ApiPropertyOptional({ description: '도메인 용어 Prompt 사용(기본 false — 음성에 없는 용어 삽입 위험 평가 결과 문서 112)' })
  @IsOptional()
  @IsBoolean()
  domainPrompt?: boolean;

  @ApiPropertyOptional({ description: '같은 녹음·같은 모델 설정의 결과가 있어도 새로 전사(기존 결과는 보존)' })
  @IsOptional()
  @IsBoolean()
  retranscribe?: boolean;
}

export class SegmentChangeDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  segmentIndex!: number;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  text?: string;

  @ApiPropertyOptional({ enum: SPEAKER_LABELS })
  @IsOptional()
  @IsIn(SPEAKER_LABELS as unknown as string[])
  speakerLabel?: (typeof SPEAKER_LABELS)[number];
}

export class CreateRevisionDto {
  @ApiProperty({ description: '클라이언트가 본 현재 Revision 번호(낙관적 동시성 — 다르면 409)', minimum: 0 })
  @IsInt()
  @Min(0)
  baseRevision!: number;

  @ApiProperty({ enum: REVISION_TYPES.filter((t) => t !== 'REVIEW_COMPLETED') })
  @IsIn(['TEXT_CORRECTION', 'SPEAKER_LABEL_UPDATE'])
  revisionType!: 'TEXT_CORRECTION' | 'SPEAKER_LABEL_UPDATE';

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @ApiProperty({ type: [SegmentChangeDto] })
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SegmentChangeDto)
  changes!: SegmentChangeDto[];
}

export class FinalizeTranscriptDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  baseRevision!: number;

  @ApiProperty({ description: '치료사가 원본 음성과 중요 표현(좌우·숫자·부정 등)을 확인했음', example: true })
  @Equals(true)
  criticalTermsReviewed!: true;
}
