import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, StreamableFile } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, type FileUploadIntentResponse, type FileView } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { RawResponse } from '../common/decorators/raw-response.decorator.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';
import { FileUploadIntentDto } from './dto/file.dto.js';
import { FilesService } from './files.service.js';

/** RFC 5987 filename* (UTF-8). 따옴표·제어 문자는 이미 sanitizeFileName에서 제거되었다 */
const contentDisposition = (name: string | null) => {
  const safe = (name ?? 'download').replace(/["\\]/g, '_');
  return `attachment; filename="${safe.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
};

@ApiTags('Files')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('upload-intent')
  @ApiOperation({ summary: '업로드 의도 생성 → 서명 PUT URL(staging, 짧은 만료)', description: '권한·동의·MIME·크기 확인. URL은 응답으로만 전달되며 로그에 남기지 않는다.' })
  async createIntent(@CurrentUser() ctx: AuthContext, @Body() dto: FileUploadIntentDto, @RequestId() rid?: string): Promise<FileUploadIntentResponse> {
    return this.files.createUploadIntent(ctx, dto, rid);
  }

  @Post(':fileId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '업로드 완료 확인', description: '서버가 객체를 읽어 크기·SHA-256·형식(magic bytes)을 검증한 뒤 READY. 실패 시 REJECTED + FILE_UPLOAD_INVALID(422).' })
  async complete(@CurrentUser() ctx: AuthContext, @Param('fileId', new ParseUUIDPipe()) fileId: string, @RequestId() rid?: string): Promise<FileView> {
    return this.files.complete(ctx, fileId, rid);
  }

  @Get(':fileId')
  @ApiOperation({ summary: '파일 정보' })
  async get(@CurrentUser() ctx: AuthContext, @Param('fileId', new ParseUUIDPipe()) fileId: string, @RequestId() rid?: string): Promise<FileView> {
    return this.files.get(ctx, fileId, rid);
  }

  @Get(':fileId/download')
  @RawResponse()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: '파일 다운로드(서버 경유)', description: '권한 확인·감사 로그 후 스트리밍. Content-Disposition: attachment, nosniff, no-store.' })
  async download(@CurrentUser() ctx: AuthContext, @Param('fileId', new ParseUUIDPipe()) fileId: string, @RequestId() rid?: string): Promise<StreamableFile> {
    const { stream, file } = await this.files.download(ctx, fileId, rid);
    return new StreamableFile(stream, {
      type: file.mimeType,
      length: Number(file.sizeBytes),
      disposition: contentDisposition(file.originalFileName),
    });
  }

  @Delete(':fileId')
  @ApiOperation({ summary: '삭제 요청(DELETE_PENDING → Worker가 객체 삭제)' })
  async remove(@CurrentUser() ctx: AuthContext, @Param('fileId', new ParseUUIDPipe()) fileId: string, @RequestId() rid?: string): Promise<FileView> {
    return this.files.requestDelete(ctx, fileId, rid);
  }
}
