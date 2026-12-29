import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { MEDIA_PURPOSES, type FileUploadIntentRequest, type MediaPurpose } from '@remove/shared-types';

export class FileUploadIntentDto implements FileUploadIntentRequest {
  @ApiProperty({ enum: MEDIA_PURPOSES, description: 'STEP 07 허용: DIAGNOSTIC_TEST(개발·테스트), ANALYSIS_INPUT(담당 치료사·환자 본인, 동의 필요)' })
  @IsIn(MEDIA_PURPOSES)
  purpose!: MediaPurpose;

  @ApiProperty({ example: 'pipeline-check.txt', description: '표시용 이름(경로 제거). 저장 키에는 사용하지 않는다' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ example: 'text/plain' })
  @IsString()
  @MaxLength(127)
  mimeType!: string;

  @ApiProperty({ example: 33 })
  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @ApiProperty({ description: 'SHA-256 (소문자 hex 64자)' })
  @Matches(/^[0-9a-f]{64}$/)
  sha256!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  patientId?: string;
}
