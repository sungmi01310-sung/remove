import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBody, ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { CancelPoseSessionDto, CompletePoseSessionDto, CreatePoseSessionDto, PoseSessionListQuery } from './dto/pose-session.dto.js';
import { PoseSessionsService } from './pose-sessions.service.js';

const UUID = new ParseUUIDPipe();
const CSRF = ApiHeader({ name: CSRF_HEADER, required: true });

/**
 * STEP 08 실시간 Pose 좌표 기록. ADMIN은 환자 신체 좌표에 접근할 수 없다(역할 가드).
 * 브라우저가 추론한 좌표만 받으며 원본 영상·프레임 이미지는 받지 않는다.
 */
@ApiTags('Pose Sessions')
@ApiCookieAuth(AUTH_COOKIE.access)
@ApiNotFoundResponse({ description: 'RESOURCE_NOT_FOUND (없음·권한 없음 구분 안 함)' })
@Controller()
export class PoseSessionsController {
  constructor(private readonly sessions: PoseSessionsService) {}

  @Post('pose-sessions')
  @Roles('PATIENT', 'THERAPIST')
  @CSRF
  @ApiConflictResponse({ description: 'POSE_SESSION_LIMIT · EXERCISE_DUPLICATE_REQUEST · PATIENT_INACTIVE' })
  @ApiOperation({
    summary: '좌표 기록 세션 시작',
    description: '동의(CAMERA·AI_PROCESSING·LANDMARK_DATA_STORAGE) 필요(403 CONSENT_REQUIRED). 서버가 아는 모델 체크섬만 허용(422 POSE_MODEL_UNVERIFIED). 출처는 CLIENT_MODEL로 고정.',
  })
  create(@CurrentUser() ctx: AuthContext, @Body() dto: CreatePoseSessionDto, @RequestId() rid?: string) {
    return this.sessions.create(ctx, dto, rid);
  }

  @Get('pose-sessions/:sessionId')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '좌표 기록 세션 상세(메타데이터·클라이언트 보고 성능)' })
  get(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @RequestId() rid?: string) {
    return this.sessions.get(ctx, id, rid);
  }

  @Post('pose-sessions/:sessionId/landmark-batches')
  @Roles('PATIENT', 'THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiBody({ description: 'LandmarkBatchRequest(schemaVersion 1.0). 프레임마다 관절 33개 × [x,y,z,visibility,presence]. 미검출 프레임은 null + NO_POSE.' })
  @ApiConflictResponse({ description: 'POSE_BATCH_CONFLICT · POSE_BATCH_OUT_OF_ORDER · POSE_SESSION_NOT_ACTIVE' })
  @ApiOperation({ summary: '좌표 배치 저장', description: 'batchId 멱등(같은 내용 재전송 → replayed:true). 배치 번호는 1부터 연속.' })
  addBatch(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @Body() body: unknown, @RequestId() rid?: string) {
    return this.sessions.addBatch(ctx, id, body, rid);
  }

  @Post('pose-sessions/:sessionId/complete')
  @Roles('PATIENT', 'THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiConflictResponse({ description: 'POSE_BATCHES_INCOMPLETE(누락 배치) · POSE_SESSION_NOT_ACTIVE' })
  @ApiOperation({ summary: '좌표 기록 완료', description: '서버에 저장된 마지막 배치 번호와 일치해야 완료. clientStats는 CLIENT_REPORTED로 저장.' })
  complete(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @Body() dto: CompletePoseSessionDto, @RequestId() rid?: string) {
    return this.sessions.complete(ctx, id, dto, rid);
  }

  @Post('pose-sessions/:sessionId/cancel')
  @Roles('PATIENT', 'THERAPIST')
  @CSRF
  @HttpCode(200)
  @ApiOperation({ summary: '좌표 기록 취소', description: '저장된 좌표 Chunk를 삭제한다.' })
  cancel(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @Body() dto: CancelPoseSessionDto, @RequestId() rid?: string) {
    return this.sessions.cancel(ctx, id, dto, rid);
  }

  @Get('pose-sessions/:sessionId/chunks/:sequence')
  @Roles('PATIENT', 'THERAPIST')
  @ApiOperation({ summary: '저장된 좌표 배치 원본(서버 경유)', description: '환자 본인·담당 치료사만. 열람은 감사 로그(POSE_DATA_VIEWED)에 남는다.' })
  chunk(@CurrentUser() ctx: AuthContext, @Param('sessionId', UUID) id: string, @Param('sequence', ParseIntPipe) seq: number, @RequestId() rid?: string) {
    return this.sessions.chunk(ctx, id, seq, rid);
  }

  @Get('patients/me/pose-sessions')
  @Roles('PATIENT')
  @ApiOperation({ summary: '내 좌표 기록 세션 목록' })
  mine(@CurrentUser() ctx: AuthContext, @Query() q: PoseSessionListQuery) {
    return this.sessions.mine(ctx, q);
  }

  @Get('patients/:patientId/pose-sessions')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '환자 좌표 기록 세션 목록(담당 치료사)' })
  forPatient(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Query() q: PoseSessionListQuery, @RequestId() rid?: string) {
    return this.sessions.forPatient(ctx, patientId, q, rid);
  }
}
