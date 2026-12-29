import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { IsClientRequestId, TrimToNull } from '../common/validation/decorators.js';
import { PatientCheckInsService } from './patient-check-ins.service.js';

const UUID = new ParseUUIDPipe();

export class CreateCheckInDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  exerciseSessionId?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 10, description: '불편감(자기보고, 진단 지표 아님)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  discomfortScore?: number | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 5, description: '체감 난이도(자기보고)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  perceivedDifficulty?: number | null;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(1000)
  conditionNote?: string | null;

  @ApiPropertyOptional({ description: '담당 치료사 확인 요청' })
  @IsOptional()
  @IsBoolean()
  requestsTherapistReview?: boolean;

  @ApiProperty()
  @IsClientRequestId()
  clientRequestId!: string;
}

@ApiTags('Patient Check-ins')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class PatientCheckInsController {
  constructor(private readonly checkIns: PatientCheckInsService) {}

  @Post('patients/me/check-ins')
  @Roles('PATIENT')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '내 상태 기록(자기보고)', description: '불편감 0~10·난이도 1~5·메모. clientRequestId 멱등. 진단·회복 지표로 사용하지 않는다.' })
  create(@CurrentUser() ctx: AuthContext, @Body() dto: CreateCheckInDto, @RequestId() rid?: string) {
    return this.checkIns.create(ctx, dto, rid);
  }

  @Get('patients/me/check-ins')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 상태 기록 목록' })
  mine(@CurrentUser() ctx: AuthContext) {
    return this.checkIns.mine(ctx);
  }

  @Get('patients/:patientId/check-ins')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 상태 기록(담당 치료사)' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.checkIns.forPatient(ctx, patientId, rid);
  }

  @Post('check-ins/:checkInId/acknowledge')
  @Roles('THERAPIST')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '확인 요청 확인 처리(담당 치료사)' })
  acknowledge(@CurrentUser() ctx: AuthContext, @Param('checkInId', UUID) id: string, @RequestId() rid?: string) {
    return this.checkIns.acknowledge(ctx, id, rid);
  }
}
