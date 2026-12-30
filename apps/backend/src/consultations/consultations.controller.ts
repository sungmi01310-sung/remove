import { Body, Controller, Get, HttpCode, Param, ParseBoolPipe, ParseUUIDPipe, Post, Query, Res, StreamableFile, Delete } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AUTH_COOKIE } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { RawResponse } from '../common/decorators/raw-response.decorator.js';
import { ConsultationsService } from './consultations.service.js';
import { CreateConsultationDto, CreateRecordingDto, CreateRevisionDto, FinalizeTranscriptDto, RecordingUploadIntentDto, RequestTranscriptionDto } from './dto/consultation.dto.js';

const UUID = new ParseUUIDPipe({ version: undefined });

/**
 * STEP 14 상담 녹음·전사 API(담당 치료사 전용). ADMIN·환자는 접근하지 않는다(ADMIN은 운영 지표만).
 * 전사 결과는 초안이며 치료사 검토 확정 전에는 상담 기록이 아니다. 진단·처방·치료 계획 변경을 하지 않는다.
 */
@ApiTags('Consultations')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class ConsultationsController {
  constructor(private readonly svc: ConsultationsService) {}

  @Post('patients/:patientId/consultations')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '상담 세션 생성(담당 환자)' })
  create(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @Body() dto: CreateConsultationDto, @RequestId() rid?: string) {
    return this.svc.create(ctx, patientId, dto.title, rid);
  }

  @Get('patients/:patientId/consultations')
  @Roles('THERAPIST')
  list(@CurrentUser() ctx: AuthContext, @Param('patientId', UUID) patientId: string, @RequestId() rid?: string) {
    return this.svc.list(ctx, patientId, rid);
  }

  @Get('consultations/:id')
  @Roles('THERAPIST')
  get(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.get(ctx, id, rid);
  }

  @Post('consultations/:id/recordings')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '녹음 세션 생성 — 동의(AUDIO_RECORDING·AUDIO_STORAGE) + 참여자 녹음 고지·동의 확인 필요' })
  createRecording(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() _dto: CreateRecordingDto, @RequestId() rid?: string) {
    return this.svc.createRecording(ctx, id, rid);
  }

  @Get('consultation-recordings/:id')
  @Roles('THERAPIST')
  getRecording(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.getRecording(ctx, id, rid);
  }

  @Post('consultation-recordings/:id/upload')
  @Roles('THERAPIST')
  @HttpCode(200)
  @ApiOperation({ summary: '음성 업로드 요청(사전 서명 PUT URL — staging, 서버 생성 키). Base64 JSON 업로드 없음' })
  upload(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: RecordingUploadIntentDto, @RequestId() rid?: string) {
    return this.svc.uploadIntent(ctx, id, dto, rid);
  }

  @Post('consultation-recordings/:id/finalize')
  @Roles('THERAPIST')
  @HttpCode(200)
  @ApiOperation({ summary: '업로드 완료 — 서버가 크기·SHA-256·파일 시그니처 검증(코덱·길이는 전사 단계에서 디코딩 검증)' })
  finalize(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.finalizeUpload(ctx, id, rid);
  }

  @Post('consultation-recordings/:id/transcriptions')
  @Roles('THERAPIST')
  @HttpCode(202)
  @ApiOperation({ summary: 'AI 전사 요청(TRANSCRIPTION 작업, 사전 학습 Whisper 로컬 추론). 동의 4종 필요' })
  transcribe(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: RequestTranscriptionDto, @RequestId() rid?: string) {
    return this.svc.requestTranscription(ctx, id, dto, rid ?? '');
  }

  @Get('consultation-recordings/:id/audio')
  @Roles('THERAPIST')
  @RawResponse()
  @ApiOperation({ summary: '원본 음성 재생(인증된 서버 경유 스트림, AUDIO_STORAGE 동의 필요)' })
  async audio(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Res({ passthrough: true }) res: Response, @RequestId() rid?: string) {
    const a = await this.svc.audio(ctx, id, rid);
    res.setHeader('Content-Type', a.mimeType);
    res.setHeader('Content-Length', String(a.size));
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(a.stream);
  }

  @Delete('consultation-recordings/:id')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '녹음 삭제(원본 음성 삭제, includeTranscripts=true면 전사 텍스트도 삭제). 진행 중 전사는 취소' })
  remove(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Query('includeTranscripts', new ParseBoolPipe({ optional: true })) include?: boolean, @RequestId() rid?: string) {
    return this.svc.deleteRecording(ctx, id, Boolean(include), rid);
  }

  @Get('transcriptions/:id')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '전사 조회(AI 원문 + 검토 Revision 반영, CONSULTATION_TRANSCRIPT_STORAGE 동의 필요)' })
  transcript(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.getTranscript(ctx, id, rid);
  }

  @Get('transcriptions/:id/revisions')
  @Roles('THERAPIST')
  revisions(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.listRevisions(ctx, id, rid);
  }

  @Post('transcriptions/:id/revisions')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '전사 수정 Revision(바뀐 세그먼트만, baseRevision 낙관적 동시성 — 충돌 409)' })
  revise(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: CreateRevisionDto, @RequestId() rid?: string) {
    return this.svc.createRevision(ctx, id, dto, rid);
  }

  @Post('transcriptions/:id/finalize')
  @Roles('THERAPIST')
  @HttpCode(200)
  @ApiOperation({ summary: '검토 확정(치료사) — 중요 표현 확인 필요' })
  finalizeTranscript(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: FinalizeTranscriptDto, @RequestId() rid?: string) {
    return this.svc.finalize(ctx, id, dto.baseRevision, rid);
  }

  @Get('transcriptions/:id/reviewed-input')
  @Roles('THERAPIST')
  @ApiOperation({ summary: 'STEP 15 입력 Contract(확정된 Reviewed Transcript만, LLM 호출 없음)' })
  reviewedInput(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.reviewedInput(ctx, id, rid);
  }
}
