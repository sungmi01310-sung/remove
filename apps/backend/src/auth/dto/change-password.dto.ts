import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { IsPasswordPolicy } from './password-policy.validator.js';

export class ChangePasswordDto {
  @ApiProperty({ example: '<현재 비밀번호>' })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  currentPassword!: string;

  @ApiProperty({ example: '<새 비밀번호 15자 이상>' })
  @IsString()
  @IsPasswordPolicy()
  newPassword!: string;
}
