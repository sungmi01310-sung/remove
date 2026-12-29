import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { AUTH_COOKIE, CSRF_HEADER, RECORD_VISIBILITIES } from '@remove/shared-types';
import type { RecordVisibility } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { Trim } from '../common/validation/decorators.js';
import { FeedbackService } from './feedback.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

export class CreateFeedbackDto {
  @ApiProperty({ maxLength: 2000 })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content!: string;

  @ApiPropertyOptional({ enum: RECORD_VISIBILITIES, default: 'PATIENT_VISIBLE', description: 'INTERNAL은 내부 기록(공개 불가)' })
  @IsOptional()
  @IsIn(RECORD_VISIBILITIES)
  visibility?: RecordVisibility;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  rehabPlanId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  exerciseSessionId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  checkInId?: string | null;
}

export class UpdateFeedbackDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  revision!: number;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content?: string;

  @ApiPropertyOptional({ enum: RECORD_VISIBILITIES })
  @IsOptional()
  @IsIn(RECORD_VISIBILITIES)
  visibility?: RecordVisibility;
}

export class PublishFeedbackDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  revision!: number;
}

@ApiTags('Therapist Feedback')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get('patients/me/feedback')
  @Roles('PATIENT')
  @ApiOperation({ summary: '나에게 공개된 치료사 피드백' })
  mine(@CurrentUser() ctx: AuthContext) {
    return this.feedback.listMine(ctx);
  }

  @Get('patients/:patientId/feedback')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 피드백 목록(담당 치료사, 초안·내부 기록 포함)' })
  list(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.feedback.listForTherapist(ctx, patientId, rid);
  }

  @Post('patients/:patientId/feedback')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '피드백 초안 작성' })
  create(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: CreateFeedbackDto, @RequestId() rid?: string) {
    return this.feedback.create(ctx, patientId, dto, rid);
  }

  @Patch('feedback/:feedbackId')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '피드백 초안 수정(작성자, revision 필수)' })
  update(@CurrentUser() ctx: AuthContext, @Param('feedbackId', UUID) id: string, @Body() dto: UpdateFeedbackDto, @RequestId() rid?: string) {
    return this.feedback.update(ctx, id, dto.revision, { content: dto.content, visibility: dto.visibility }, rid);
  }

  @Post('feedback/:feedbackId/publish')
  @Roles('THERAPIST')
  @CSRF
  @ApiOperation({ summary: '피드백 환자 공개', description: 'PATIENT_VISIBLE 초안만. 공개 후 수정 불가.' })
  publish(@CurrentUser() ctx: AuthContext, @Param('feedbackId', UUID) id: string, @Body() dto: PublishFeedbackDto, @RequestId() rid?: string) {
    return this.feedback.publish(ctx, id, dto.revision, rid);
  }
}
