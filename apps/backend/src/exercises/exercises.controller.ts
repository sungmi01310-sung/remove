import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { CreateExerciseDto, ListExercisesQuery, UpdateExerciseDto } from './dto/exercise.dto.js';
import { ExercisesService } from './exercises.service.js';

/** 운동 라이브러리 — THERAPIST 전용(기관 범위). ADMIN·PATIENT는 403. 환자는 배정된 계획을 통해서만 운동 내용을 본다. */
@ApiTags('Exercises')
@ApiCookieAuth(AUTH_COOKIE.access)
@Roles('THERAPIST')
@Controller('exercises')
export class ExercisesController {
  constructor(private readonly exercises: ExercisesService) {}

  @Get()
  @ApiOperation({ summary: '운동 콘텐츠 검색', description: 'keyword·category·bodyRegion·equipment·status 필터, page/limit(최대 100) 서버 페이지네이션.' })
  list(@CurrentUser() ctx: AuthContext, @Query() q: ListExercisesQuery) {
    return this.exercises.list(ctx, q);
  }

  @Get(':exerciseId')
  @ApiOperation({ summary: '운동 상세(현재 발행본 + 편집 중 DRAFT)' })
  @ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND (없음·다른 기관)' })
  detail(@CurrentUser() ctx: AuthContext, @Param('exerciseId', new ParseUUIDPipe()) id: string) {
    return this.exercises.detail(ctx, id);
  }

  @Get(':exerciseId/versions')
  @ApiOperation({ summary: '운동 콘텐츠 버전 이력' })
  versions(@CurrentUser() ctx: AuthContext, @Param('exerciseId', new ParseUUIDPipe()) id: string) {
    return this.exercises.versions(ctx, id);
  }

  @Post()
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '운동 콘텐츠 등록(DRAFT v1)', description: '발행 전에는 계획에 배정할 수 없다. 외부 영상 URL은 저장하지 않는다.' })
  create(@CurrentUser() ctx: AuthContext, @Body() dto: CreateExerciseDto, @RequestId() rid?: string) {
    return this.exercises.create(ctx, dto, rid);
  }

  @Patch(':exerciseId')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '운동 콘텐츠 수정', description: 'DRAFT 버전에만 반영. 발행본이 있으면 복사해 새 DRAFT(version+1)를 만든다 — 기존 계획의 운동 설명은 바뀌지 않는다.' })
  update(@CurrentUser() ctx: AuthContext, @Param('exerciseId', new ParseUUIDPipe()) id: string, @Body() dto: UpdateExerciseDto, @RequestId() rid?: string) {
    return this.exercises.update(ctx, id, dto, rid);
  }

  @Post(':exerciseId/publish')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: 'DRAFT 버전 발행', description: '발행된 버전은 수정할 수 없다(DB 트리거).' })
  publish(@CurrentUser() ctx: AuthContext, @Param('exerciseId', new ParseUUIDPipe()) id: string, @RequestId() rid?: string) {
    return this.exercises.publish(ctx, id, rid);
  }

  @Post(':exerciseId/archive')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '운동 보관', description: '신규 배정만 차단. 기존 계획·수행 기록은 보존(삭제 API 없음).' })
  archive(@CurrentUser() ctx: AuthContext, @Param('exerciseId', new ParseUUIDPipe()) id: string, @RequestId() rid?: string) {
    return this.exercises.archive(ctx, id, rid);
  }
}
