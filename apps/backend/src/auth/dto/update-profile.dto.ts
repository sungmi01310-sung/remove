import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { TrimString } from './email.transform.js';

/** 본인 프로필 수정 — name만 허용. role·organizationId·status·passwordHash·email은 DTO에 없으므로 보내면 400 */
export class UpdateProfileDto {
  @ApiProperty({ example: '새 이름', minLength: 2, maxLength: 50 })
  @TrimString()
  @IsString()
  @Length(2, 50)
  name!: string;
}
