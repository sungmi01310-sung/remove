import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { IsDateOnly, TrimToNull } from '../common/validation/decorators.js';
import { ExerciseSchedulesService } from './exercise-schedules.service.js';

const UUID = new ParseUUIDPipe();

export class DateRangeQuery {
  @ApiPropertyOptional({ example: '2027-01-04', description: '기본: 오늘(기관 시간대)' })
  @IsOptional()
  @IsDateOnly()
  from?: string;

  @ApiPropertyOptional({ example: '2027-01-17', description: '기본: from + 13일, 최대 92일 범위' })
  @IsOptional()
  @IsDateOnly()
  to?: string;
}

export class SkipScheduleDto {
  @ApiPropertyOptional({ maxLength: 300, description: '선택적 사유(의학적 해석 없음)' })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(300)
  reason?: string | null;
}

@ApiTags('Exercise Schedules')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class ExerciseSchedulesController {
  constructor(private readonly schedules: ExerciseSchedulesService) {}

  @Get('patients/me/schedules/today')
  @Roles('PATIENT')
  @ApiOperation({ summary: '오늘의 운동(PATIENT)', description: "기관 시간대 기준 오늘. state: HAS_SCHEDULE / NO_SCHEDULE_TODAY / WAITING_FOR_PLAN" })
  today(@CurrentUser() ctx: AuthContext) {
    return this.schedules.myToday(ctx);
  }

  @Get('patients/me/schedules')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 운동 일정(기간)' })
  mine(@CurrentUser() ctx: AuthContext, @Query() q: DateRangeQuery) {
    return this.schedules.mine(ctx, q.from, q.to);
  }

  @Get('patients/:patientId/schedules')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 운동 일정(담당 치료사)' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Query() q: DateRangeQuery, @RequestId() rid?: string) {
    return this.schedules.forPatient(ctx, patientId, q.from, q.to, rid);
  }

  @Post('exercise-schedules/:scheduleId/skip')
  @Roles('PATIENT')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '운동 건너뛰기(PATIENT)', description: '오늘·지난 미수행 일정만. 이미 건너뛴 일정은 그대로 반환(멱등).' })
  skip(@CurrentUser() ctx: AuthContext, @Param('scheduleId', UUID) id: string, @Body() dto: SkipScheduleDto, @RequestId() rid?: string) {
    return this.schedules.skip(ctx, id, dto.reason, rid);
  }
}
