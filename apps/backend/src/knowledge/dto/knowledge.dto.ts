import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { Equals, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import {
  KNOWLEDGE_CATEGORIES,
  KNOWLEDGE_QUESTION_MAX_LENGTH,
  KNOWLEDGE_QUESTION_MIN_LENGTH,
  KNOWLEDGE_RETRIEVAL_STRATEGIES,
  KNOWLEDGE_SEARCH_MAX_RESULTS,
  KNOWLEDGE_VISIBILITIES,
  type AskKnowledgeQuestionRequest,
  type CreateKnowledgeDocumentRequest,
  type CreateKnowledgeVersionRequest,
  type KnowledgeCategory,
  type KnowledgeRetrievalStrategy,
  type KnowledgeSearchRequest,
  type KnowledgeVisibility,
} from '@remove/shared-types';

/** 앞뒤 공백·연속 공백·제어 문자 정리(뜻이 있는 기호·숫자는 그대로 둔다) */
const clean = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .normalize('NFC')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f\s]+/g, ' ')
        .trim()
    : value;

export class CreateKnowledgeVersionDto implements CreateKnowledgeVersionRequest {
  @ApiProperty({ description: 'RAG_DOCUMENT 용도로 업로드를 마친 파일 ID' })
  @IsUUID()
  fileId!: string;

  @ApiPropertyOptional({ maxLength: 40, description: '문서에 적힌 버전 표기' })
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  versionLabel?: string;
}

export class CreateKnowledgeDocumentDto extends CreateKnowledgeVersionDto implements CreateKnowledgeDocumentRequest {
  @ApiProperty({ maxLength: 200 })
  @Transform(clean)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiProperty({ enum: KNOWLEDGE_CATEGORIES })
  @IsIn(KNOWLEDGE_CATEGORIES)
  category!: KnowledgeCategory;

  @ApiPropertyOptional({ enum: KNOWLEDGE_VISIBILITIES, default: 'ORGANIZATION', description: 'GLOBAL은 공용 문서 공개 권한이 있어야 등록할 수 있다' })
  @IsOptional()
  @IsIn(KNOWLEDGE_VISIBILITIES)
  visibility?: KnowledgeVisibility;

  @ApiPropertyOptional({ description: '표시용 출처 주소(서버가 접속하지 않는다)' })
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  sourceUrl?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(200)
  publisher?: string;

  @ApiPropertyOptional({ maxLength: 200, description: '이용 허락(라이선스)' })
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(200)
  license?: string;

  @ApiProperty({ description: '자료를 등록·사용할 권한이 있음을 확인(true 필수)', example: true })
  @Equals(true)
  usageRightsConfirmed!: true;
}

export class PageQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class ListKnowledgeDocumentsDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: KNOWLEDGE_CATEGORIES })
  @IsOptional()
  @IsIn(KNOWLEDGE_CATEGORIES)
  category?: KnowledgeCategory;
}

export class ReasonDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class PublishKnowledgeVersionDto {
  @ApiProperty({ description: '추출된 본문을 검토했음(true 필수)', example: true })
  @Equals(true)
  contentReviewed!: true;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class SearchKnowledgeDto implements KnowledgeSearchRequest {
  @ApiProperty({ minLength: KNOWLEDGE_QUESTION_MIN_LENGTH, maxLength: KNOWLEDGE_QUESTION_MAX_LENGTH })
  @Transform(clean)
  @IsString()
  @MinLength(KNOWLEDGE_QUESTION_MIN_LENGTH)
  @MaxLength(KNOWLEDGE_QUESTION_MAX_LENGTH)
  query!: string;

  @ApiPropertyOptional({ enum: KNOWLEDGE_CATEGORIES })
  @IsOptional()
  @IsIn(KNOWLEDGE_CATEGORIES)
  category?: KnowledgeCategory;

  @ApiPropertyOptional({ minimum: 1, maximum: KNOWLEDGE_SEARCH_MAX_RESULTS, default: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(KNOWLEDGE_SEARCH_MAX_RESULTS)
  limit?: number;

  @ApiPropertyOptional({ enum: KNOWLEDGE_RETRIEVAL_STRATEGIES, description: '검색 방식 비교. KNOWLEDGE_DEBUG_ENABLED인 환경에서만 적용되고 그 외에는 무시한다' })
  @IsOptional()
  @IsIn(KNOWLEDGE_RETRIEVAL_STRATEGIES)
  strategy?: KnowledgeRetrievalStrategy;
}

export class AskKnowledgeQuestionDto implements AskKnowledgeQuestionRequest {
  @ApiProperty({ minLength: KNOWLEDGE_QUESTION_MIN_LENGTH, maxLength: KNOWLEDGE_QUESTION_MAX_LENGTH, description: '환자 이름 등 식별정보를 넣지 않는다' })
  @Transform(clean)
  @IsString()
  @MinLength(KNOWLEDGE_QUESTION_MIN_LENGTH)
  @MaxLength(KNOWLEDGE_QUESTION_MAX_LENGTH)
  question!: string;

  @ApiPropertyOptional({ enum: KNOWLEDGE_CATEGORIES })
  @IsOptional()
  @IsIn(KNOWLEDGE_CATEGORIES)
  category?: KnowledgeCategory;
}

export class SetKnowledgePermissionDto {
  @ApiProperty({ description: '문서 등록·처리·삭제' })
  @IsBoolean()
  canManage!: boolean;

  @ApiProperty({ description: '기관 문서 공개·철회' })
  @IsBoolean()
  canPublish!: boolean;
}

export class CreateKnowledgeIndexDto {
  @ApiProperty({ enum: ['multilingual-e5-small', 'multilingual-e5-base', 'bge-m3'] })
  @IsIn(['multilingual-e5-small', 'multilingual-e5-base', 'bge-m3'])
  modelId!: 'multilingual-e5-small' | 'multilingual-e5-base' | 'bge-m3';
}
