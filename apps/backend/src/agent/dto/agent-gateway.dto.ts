import { Type } from 'class-transformer';
import { ArrayMaxSize, Equals, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { AGENT_INTENTS, AGENT_OUTPUT_TYPES, AGENT_PERIODS, AGENT_SECTION_TYPES, AGENT_VERIFICATIONS, type AgentRunStatus } from '@remove/shared-types';
import { RUNNING_STATUSES } from '../agent.constants.js';

/* AI 서버 → Gateway 요청 형식. 정의하지 않은 항목은 ValidationPipe가 거부한다. */
const EVIDENCE_ID = /^E[0-9]{3,6}$/;
const NAME = /^[a-zA-Z0-9_.-]{1,60}$/;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const notNull = (key: string) => ValidateIf((o: Record<string, unknown>) => o[key] !== null && o[key] !== undefined);

class SpanDto {
  @IsString() @MaxLength(120) spanKey!: string;
  @notNull('parentKey') @IsString() @MaxLength(120) parentKey?: string | null;
  @IsIn(['NODE', 'LLM']) kind!: string;
  @Matches(NAME) name!: string;
  @IsIn(['RUNNING', 'COMPLETED', 'FAILED', 'INTERRUPTED']) status!: string;
  @IsISO8601() startedAt!: string;
  @notNull('endedAt') @IsISO8601() endedAt?: string | null;
  @notNull('durationMs') @IsInt() @Min(0) durationMs?: number | null;
  @notNull('resultCount') @IsInt() @Min(0) resultCount?: number | null;
  @notNull('errorCode') @Matches(CODE) errorCode?: string | null;
  @notNull('modelId') @IsString() @MaxLength(80) modelId?: string | null;
  @notNull('promptVersion') @IsString() @MaxLength(40) promptVersion?: string | null;
  @notNull('inputTokens') @IsInt() @Min(0) inputTokens?: number | null;
  @notNull('outputTokens') @IsInt() @Min(0) outputTokens?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(100) retryCount?: number;
}
class PlannedToolDto {
  @Matches(NAME) toolName!: string;
  @Matches(NAME) skill!: string;
}
class PlanDto {
  @IsIn(AGENT_INTENTS) intent!: string;
  @IsIn(['RULE', 'LLM', 'MEMORY']) intentSource!: string;
  @IsIn(['FAST_PATH', 'SUPERVISOR']) route!: string;
  @notNull('period') @IsIn(AGENT_PERIODS) period!: string | null;
  @notNull('outputType') @IsIn(AGENT_OUTPUT_TYPES) outputType!: string | null;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PlannedToolDto) toolCalls!: PlannedToolDto[];
}
export class AgentEventsDto {
  @notNull('status') @IsIn(RUNNING_STATUSES) status!: AgentRunStatus | null;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SpanDto) spans!: SpanDto[];
  @notNull('plan') @ValidateNested() @Type(() => PlanDto) plan!: PlanDto | null;
}

export class AgentToolRunDto {
  @IsString() @Matches(/^[\w:.-]{1,80}$/) toolCallId!: string;
  @IsObject() arguments!: Record<string, unknown>;
}

export class AgentEvidenceResolveDto {
  @IsArray() @ArrayMaxSize(100) @Matches(EVIDENCE_ID, { each: true }) evidenceIds!: string[];
}

export class AgentArtifactDto {
  @IsObject() content!: Record<string, unknown>;
}

class ClaimDto {
  @Matches(/^[\w-]{1,40}$/) claimId!: string;
  @IsString() @MaxLength(3000) text!: string;
  @IsArray() @ArrayMaxSize(100) @Matches(EVIDENCE_ID, { each: true }) evidenceIds!: string[];
  @IsIn(['RULE', 'LLM']) origin!: string;
  @IsIn(AGENT_VERIFICATIONS) verification!: string;
  @IsArray() @ArrayMaxSize(20) @Matches(CODE, { each: true }) flags!: string[];
}
class SectionDto {
  @IsIn(AGENT_SECTION_TYPES) type!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ClaimDto) claims!: ClaimDto[];
}
class DraftContentDto {
  @Equals('1.0') schemaVersion!: string;
  @IsIn(AGENT_OUTPUT_TYPES) outputType!: string;
  @IsString() @MaxLength(200) title!: string;
  @notNull('period') @IsObject() period!: Record<string, unknown> | null;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SectionDto) sections!: SectionDto[];
  @IsArray() @ArrayMaxSize(50) @IsObject({ each: true }) missingRecords!: Record<string, unknown>[];
  @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) measurementLimitations!: string[];
  @IsArray() @ArrayMaxSize(50) @IsObject({ each: true }) conflicts!: Record<string, unknown>[];
  @IsArray() @ArrayMaxSize(20) @IsObject({ each: true }) toolFailures!: Record<string, unknown>[];
  @IsObject() excluded!: Record<string, unknown>;
  @IsArray() @ArrayMaxSize(200) @IsObject({ each: true }) removedClaims!: { reasons: string[] }[];
  @notNull('notice') @IsString() @MaxLength(500) notice!: string | null;
  @IsBoolean() reviewRequired!: boolean;
}
export class AgentDraftDto {
  @IsObject() @ValidateNested() @Type(() => DraftContentDto) content!: DraftContentDto;
  @IsArray() @ArrayMaxSize(400) @Matches(EVIDENCE_ID, { each: true }) evidenceIds!: string[];
}
