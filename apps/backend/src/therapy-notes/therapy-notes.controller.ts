import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { ApproveTherapyNoteDto, EditTherapyNoteDto, GenerateTherapyNoteDto, RejectTherapyNoteDto } from './dto/therapy-note.dto.js';
import { TherapyNotesService } from './therapy-notes.service.js';

const UUID = new ParseUUIDPipe({ version: undefined });

/**
 * STEP 15 AI 치료 일지 초안 API(담당 치료사 전용). ADMIN·환자는 접근하지 않는다.
 * AI 초안은 진단·처방·치료 계획 변경이 아니며, 치료사 검토·확정 전에는 공식 기록이 아니다.
 */
@ApiTags('TherapyNotes')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class TherapyNotesController {
  constructor(private readonly svc: TherapyNotesService) {}

  @Post('consultations/:id/therapy-notes/generate')
  @Roles('THERAPIST')
  @HttpCode(202)
  @ApiOperation({ summary: 'AI 치료 일지 초안 생성 요청(확정 전사본만, 로컬 LLM, 동의 2종 필요)' })
  generate(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: GenerateTherapyNoteDto, @RequestId() rid?: string) {
    return this.svc.generate(ctx, id, dto, rid ?? '');
  }

  @Get('consultations/:id/therapy-notes')
  @Roles('THERAPIST')
  list(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.listForConsultation(ctx, id, rid);
  }

  @Get('therapy-notes/:id')
  @Roles('THERAPIST')
  get(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.get(ctx, id, rid);
  }

  @Get('therapy-notes/:id/revisions')
  @Roles('THERAPIST')
  revisions(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @RequestId() rid?: string) {
    return this.svc.revisions(ctx, id, rid);
  }

  @Patch('therapy-notes/:id')
  @Roles('THERAPIST')
  @ApiOperation({ summary: '치료사 편집(baseRevision 낙관적 잠금, Revision 이력 추가)' })
  edit(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: EditTherapyNoteDto, @RequestId() rid?: string) {
    return this.svc.edit(ctx, id, dto, rid);
  }

  @Post('therapy-notes/:id/approve')
  @Roles('THERAPIST')
  @HttpCode(200)
  @ApiOperation({ summary: '치료사 확정 — 근거 검토 확인 필수, Mock 결과 확정 불가' })
  approve(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: ApproveTherapyNoteDto, @RequestId() rid?: string) {
    return this.svc.approve(ctx, id, dto, rid);
  }

  @Post('therapy-notes/:id/reject')
  @Roles('THERAPIST')
  @HttpCode(200)
  reject(@CurrentUser() ctx: AuthContext, @Param('id', UUID) id: string, @Body() dto: RejectTherapyNoteDto, @RequestId() rid?: string) {
    return this.svc.reject(ctx, id, dto, rid);
  }
}
