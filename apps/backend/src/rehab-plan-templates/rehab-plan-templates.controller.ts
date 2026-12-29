import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { Trim, TrimToNull } from '../common/validation/decorators.js';
import { MAX_PLAN_EXERCISES, PlanExerciseInputDto } from '../rehab-plans/dto/rehab-plan.dto.js';
import { RehabPlanTemplatesService } from './rehab-plan-templates.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

export class TemplateFieldsDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 366, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(366)
  defaultDurationDays?: number | null;
}

export class CreateTemplateDto extends TemplateFieldsDto {
  @ApiProperty({ example: '[DEMO] 하지 기본 구성' })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ type: [PlanExerciseInputDto] })
  @IsArray()
  @ArrayMaxSize(MAX_PLAN_EXERCISES)
  @ValidateNested({ each: true })
  @Type(() => PlanExerciseInputDto)
  items!: PlanExerciseInputDto[];
}

export class UpdateTemplateDto extends TemplateFieldsDto {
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

  @ApiPropertyOptional({ type: [PlanExerciseInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PLAN_EXERCISES)
  @ValidateNested({ each: true })
  @Type(() => PlanExerciseInputDto)
  items?: PlanExerciseInputDto[];
}

export class TemplateListQuery {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeArchived?: boolean;
}

@ApiTags('Rehabilitation Templates')
@ApiCookieAuth(AUTH_COOKIE.access)
@Roles('THERAPIST')
@Controller('rehab-plan-templates')
export class RehabPlanTemplatesController {
  constructor(private readonly templates: RehabPlanTemplatesService) {}

  @Get()
  @ApiOperation({ summary: '프로그램 템플릿 목록(기관 내 공유)' })
  list(@CurrentUser() ctx: AuthContext, @Query() q: TemplateListQuery) {
    return this.templates.list(ctx, q.includeArchived);
  }

  @Post()
  @CSRF
  @ApiOperation({ summary: '템플릿 생성', description: '발행된 운동 버전만. 질환·분석 결과 기반 자동 적용 없음.' })
  create(@CurrentUser() ctx: AuthContext, @Body() dto: CreateTemplateDto, @RequestId() rid?: string) {
    return this.templates.create(ctx, dto, rid);
  }

  @Patch(':templateId')
  @CSRF
  @ApiOperation({ summary: '템플릿 수정(작성자, revision 필수)', description: '기존 환자 프로그램은 바뀌지 않는다(적용 시 복사).' })
  update(@CurrentUser() ctx: AuthContext, @Param('templateId', UUID) id: string, @Body() dto: UpdateTemplateDto, @RequestId() rid?: string) {
    return this.templates.update(ctx, id, dto.revision, dto, rid);
  }

  @Post(':templateId/duplicate')
  @CSRF
  @ApiOperation({ summary: '템플릿 복제' })
  duplicate(@CurrentUser() ctx: AuthContext, @Param('templateId', UUID) id: string, @RequestId() rid?: string) {
    return this.templates.duplicate(ctx, id, rid);
  }

  @Post(':templateId/archive')
  @CSRF
  @ApiOperation({ summary: '템플릿 보관(작성자)' })
  archive(@CurrentUser() ctx: AuthContext, @Param('templateId', UUID) id: string, @RequestId() rid?: string) {
    return this.templates.archive(ctx, id, rid);
  }
}
