import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { Trim } from '../common/validation/decorators.js';
import { PostureResultsService } from './posture-results.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

export class ReviewPostureResultDto {
  @ApiProperty({ enum: ['REVIEWED', 'REJECTED'], description: '검토 완료는 임상적 유효성 인증이 아니다' })
  @IsIn(['REVIEWED', 'REJECTED'])
  decision!: 'REVIEWED' | 'REJECTED';

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ComparePostureQuery {
  @ApiProperty()
  @IsUUID()
  currentId!: string;

  @ApiPropertyOptional({ description: '생략하면 같은 환자·같은 촬영 방향의 직전 결과' })
  @IsOptional()
  @IsUUID()
  previousId?: string;
}

/**
 * STEP 09 자세 측정 결과. ADMIN은 임상 측정 결과·좌표에 접근할 수 없다(403). 환자는 공개된 본인 결과만.
 * 분석 작업 생성·상태 조회는 기존 /analysis/jobs API(STEP 07)를 사용한다.
 */
@ApiTags('Posture Results')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND (없음·권한 없음·미공개 구분 안 함)' })
@Controller()
export class PostureResultsController {
  constructor(private readonly results: PostureResultsService) {}

  @Get('patients/me/posture-results')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 자세 측정 결과(치료사가 공개한 결과만)' })
  mine(@CurrentUser() ctx: AuthContext) {
    return this.results.mine(ctx);
  }

  @Get('patients/:patientId/posture-results')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '담당 환자 자세 측정 결과 목록' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.results.forPatient(ctx, patientId, rid);
  }

  @Get('posture-results/compare')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '과거 결과와 비교', description: '비교 조건이 다르면 NOT_COMPARABLE/COMPARISON_LIMITED와 사유. 차이는 수치 변화일 뿐 치료 효과·회복을 뜻하지 않는다.' })
  compare(@CurrentUser() ctx: AuthContext, @Query() q: ComparePostureQuery, @RequestId() rid?: string) {
    return this.results.compare(ctx, q.currentId, q.previousId, rid);
  }

  @Get('posture-results/:resultId')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '자세 측정 결과 상세(통계·품질·시계열·대표 프레임·검토 이력)' })
  get(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.results.get(ctx, id, rid);
  }

  @Post('posture-results/:resultId/review')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '치료사 검토(이력 추가 — 알고리즘 출력은 바꾸지 않음)' })
  review(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @Body() dto: ReviewPostureResultDto, @RequestId() rid?: string) {
    return this.results.review(ctx, id, dto.decision, dto.note ?? null, rid);
  }

  @Post('posture-results/:resultId/publish')
  @Roles('THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '환자 공개(최근 검토가 REVIEWED인 결과만, 409 POSTURE_REVIEW_REQUIRED)' })
  publish(@CurrentUser() ctx: AuthContext, @Param('resultId', UUID) id: string, @RequestId() rid?: string) {
    return this.results.publish(ctx, id, rid);
  }
}
