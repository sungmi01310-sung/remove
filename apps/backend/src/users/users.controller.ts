import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiBadRequestResponse, ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { UpdateProfileDto } from '../auth/dto/update-profile.dto.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: '내 프로필 조회' })
  me(@CurrentUser() ctx: AuthContext) {
    return this.users.getProfile(ctx);
  }

  @Patch('me')
  @ApiHeader({ name: CSRF_HEADER, required: true })
  @ApiOperation({ summary: '내 프로필 수정', description: 'name만 수정할 수 있다. role·organizationId·status·email 등을 보내면 400.' })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR (허용되지 않은 필드 포함)' })
  update(@CurrentUser() ctx: AuthContext, @Body() dto: UpdateProfileDto, @Req() req: Request) {
    return this.users.updateProfile(ctx, { name: dto.name }, req.requestId);
  }
}
