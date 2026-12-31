import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE } from '@remove/shared-types';
import type { Response } from 'express';
import { AnalyticsPeriodQuery } from '../analytics/analytics.dto.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RawResponse } from '../common/decorators/raw-response.decorator.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { CreateReportDto, ListReportsDto, PublishReportDto, ReviewReportDto, SubmitReportDto, UpdateReportCommentDto } from './dto/report.dto.js';
import { ReportsAdminService } from './reports-admin.service.js';
import { ReportsService } from './reports.service.js';

const Id = () => Param('reportId', new ParseUUIDPipe());
const Version = () => Param('version', ParseIntPipe);

/** 저장소 주소를 알려 주지 않고 서버가 확인한 파일을 직접 보낸다 */
function send(res: Response, f: { pdf: Buffer; fileName: string }): StreamableFile {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  return new StreamableFile(f.pdf, { type: 'application/pdf', length: f.pdf.byteLength, disposition: `attachment; filename="${f.fileName}"` });
}

@ApiTags('Reports')
@ApiCookieAuth(AUTH_COOKIE.access)
@Roles('THERAPIST')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  @ApiOperation({ summary: '리포트 초안 만들기', description: '확정된 기록의 스냅샷을 저장한다. PDF는 치료사가 승인한 뒤에 만든다.' })
  create(@CurrentUser() ctx: AuthContext, @Body() dto: CreateReportDto, @RequestId() rid?: string) {
    return this.reports.create(ctx, dto, rid);
  }
  @Get()
  @ApiOperation({ summary: '담당 환자의 리포트 목록' })
  list(@CurrentUser() ctx: AuthContext, @Query() q: ListReportsDto) {
    return this.reports.list(ctx, q);
  }
  @Get(':reportId')
  @ApiOperation({ summary: '리포트와 버전 목록' })
  get(@CurrentUser() ctx: AuthContext, @Id() id: string, @RequestId() rid?: string) {
    return this.reports.get(ctx, id, rid);
  }
  @Delete(':reportId')
  @ApiOperation({ summary: '리포트 삭제', description: '공개를 거두고 본문과 PDF를 지운다. 이미 내려받은 파일은 지울 수 없다.' })
  remove(@CurrentUser() ctx: AuthContext, @Id() id: string, @RequestId() rid?: string) {
    return this.reports.remove(ctx, id, rid);
  }
  @Post(':reportId/versions')
  @ApiOperation({ summary: '최신 기록으로 새 버전 만들기', description: '앞 버전의 내용과 PDF는 바뀌지 않는다.' })
  createVersion(@CurrentUser() ctx: AuthContext, @Id() id: string, @RequestId() rid?: string) {
    return this.reports.createVersion(ctx, id, rid);
  }
  @Get(':reportId/versions/:version')
  @ApiOperation({ summary: '한 버전의 내용(미리보기)' })
  getVersion(@CurrentUser() ctx: AuthContext, @Id() id: string, @Version() version: number, @RequestId() rid?: string) {
    return this.reports.getVersion(ctx, id, version, rid);
  }
  @Patch(':reportId/versions/:version')
  @ApiOperation({ summary: '초안의 치료사 의견 고치기' })
  update(@CurrentUser() ctx: AuthContext, @Id() id: string, @Version() version: number, @Body() dto: UpdateReportCommentDto, @RequestId() rid?: string) {
    return this.reports.updateComment(ctx, id, version, dto, rid);
  }
  @Post(':reportId/versions/:version/submit')
  @HttpCode(200)
  @ApiOperation({ summary: '검토 요청' })
  submit(@CurrentUser() ctx: AuthContext, @Id() id: string, @Version() version: number, @Body() dto: SubmitReportDto, @RequestId() rid?: string) {
    return this.reports.submit(ctx, id, version, dto.contentHash, rid);
  }
  @Post(':reportId/versions/:version/review')
  @HttpCode(200)
  @ApiOperation({ summary: '승인·수정 요청·반려', description: '승인하면 PDF 만들기를 예약한다. 화면에서 본 내용의 해시가 다르면 409.' })
  review(@CurrentUser() ctx: AuthContext, @Id() id: string, @Version() version: number, @Body() dto: ReviewReportDto, @RequestId() rid?: string) {
    return this.reports.review(ctx, id, version, dto, rid);
  }
  @Post(':reportId/versions/:version/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '실패한 PDF 다시 만들기' })
  retry(@CurrentUser() ctx: AuthContext, @Id() id: string, @Version() version: number, @RequestId() rid?: string) {
    return this.reports.retry(ctx, id, version, rid);
  }
  @Get(':reportId/versions/:version/download')
  @RawResponse()
  @ApiOperation({ summary: 'PDF 내려받기', description: '받을 때마다 담당 관계·동의·근거 상태와 파일 SHA-256을 다시 확인한다.' })
  async download(@CurrentUser() ctx: AuthContext, @Id() id: string, @Version() version: number, @Res({ passthrough: true }) res: Response, @RequestId() rid?: string): Promise<StreamableFile> {
    return send(res, await this.reports.download(ctx, id, version, rid));
  }
  @Post(':reportId/publish')
  @HttpCode(200)
  @ApiOperation({ summary: '환자에게 공개' })
  publish(@CurrentUser() ctx: AuthContext, @Id() id: string, @Body() dto: PublishReportDto, @RequestId() rid?: string) {
    return this.reports.publish(ctx, id, dto.version, rid);
  }
  @Post(':reportId/unpublish')
  @HttpCode(200)
  @ApiOperation({ summary: '공개 거두기' })
  unpublish(@CurrentUser() ctx: AuthContext, @Id() id: string, @RequestId() rid?: string) {
    return this.reports.unpublish(ctx, id, rid);
  }
}

@ApiTags('Reports')
@ApiCookieAuth(AUTH_COOKIE.access)
@Roles('PATIENT')
@Controller('patients/me/reports')
export class MyReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @ApiOperation({ summary: '나에게 공개된 리포트' })
  list(@CurrentUser() ctx: AuthContext) {
    return this.reports.mine(ctx);
  }
  @Get(':reportId/download')
  @RawResponse()
  @ApiOperation({ summary: '공개된 PDF 내려받기' })
  async download(@CurrentUser() ctx: AuthContext, @Id() id: string, @Res({ passthrough: true }) res: Response, @RequestId() rid?: string): Promise<StreamableFile> {
    return send(res, await this.reports.downloadMine(ctx, id, rid));
  }
}

@ApiTags('Admin Reports')
@ApiCookieAuth(AUTH_COOKIE.access)
@Roles('ADMIN')
@Controller('admin/reports')
export class ReportsAdminController {
  constructor(private readonly admin: ReportsAdminService) {}

  @Get('operations')
  @ApiOperation({ summary: '리포트 운영 수치', description: '건수·실패 원인·처리 시간·파일 크기만. 환자와 리포트 내용은 없다.' })
  operations(@CurrentUser() ctx: AuthContext, @Query() q: AnalyticsPeriodQuery) {
    return this.admin.operations(ctx, q);
  }
}
