import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AGENT_REQUEST_MAX_LENGTH, AGENT_REQUEST_MIN_LENGTH, type CreateAgentRunRequest, type CreateAgentThreadRequest, type ReviewAgentDraftRequest } from '@remove/shared-types';

/** 앞뒤 공백·연속 공백·제어 문자 정리 */
const clean = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .normalize('NFC')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f\s]+/g, ' ')
        .trim()
    : value;
const HASH = /^[0-9a-f]{64}$/;

export class CreateAgentThreadDto implements CreateAgentThreadRequest {
  @ApiPropertyOptional({ nullable: true, description: '담당 환자 ID. 없으면 업무 문서 검색만 할 수 있다' })
  @IsOptional()
  @IsUUID()
  patientId?: string | null;
}

export class CreateAgentRunDto implements CreateAgentRunRequest {
  @ApiProperty()
  @IsUUID()
  threadId!: string;

  @ApiProperty({ minLength: AGENT_REQUEST_MIN_LENGTH, maxLength: AGENT_REQUEST_MAX_LENGTH })
  @Transform(clean)
  @IsString()
  @MinLength(AGENT_REQUEST_MIN_LENGTH)
  @MaxLength(AGENT_REQUEST_MAX_LENGTH)
  request!: string;

  @ApiPropertyOptional({ default: false, description: '실험용 운동 분류 결과를 참고 구역에 표시' })
  @IsOptional()
  @IsBoolean()
  includeExperimental?: boolean;
}

/** 결정하는 사람이 화면에서 본 초안의 식별값 */
class SeenDraftDto {
  @ApiProperty({ minimum: 1, description: '화면에서 본 초안 버전' })
  @IsInt()
  @Min(1)
  @Max(100)
  draftVersion!: number;

  @ApiProperty({ description: '화면에서 본 초안의 SHA-256' })
  @Matches(HASH)
  draftContentHash!: string;

  @ApiProperty({ description: '초안을 만들 때의 근거 상태 해시' })
  @Matches(HASH)
  evidenceSnapshotHash!: string;
}

export class ReviewAgentDraftDto extends SeenDraftDto implements ReviewAgentDraftRequest {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class RequestAgentChangesDto extends SeenDraftDto implements ReviewAgentDraftRequest {
  @ApiProperty({ minLength: 2, maxLength: 500, description: '바꿀 내용' })
  @Transform(clean)
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  comment!: string;
}

export class ListAgentThreadsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}
