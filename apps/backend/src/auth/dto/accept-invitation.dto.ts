import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { TrimString } from './email.transform.js';
import { IsPasswordPolicy } from './password-policy.validator.js';

export class InvitationTokenDto {
  @ApiProperty({ description: '초대 토큰(일회성)', example: '<초대 토큰>' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{20,128}$/)
  token!: string;
}

/** 신규 계정: name·password 필수 / 기존 계정: 해당 계정으로 로그인한 상태에서 token만 */
export class AcceptInvitationDto extends InvitationTokenDto {
  @ApiPropertyOptional({ example: '홍길동' })
  @IsOptional()
  @TrimString()
  @IsString()
  @Length(2, 50)
  name?: string;

  @ApiPropertyOptional({ example: '<새 비밀번호 15자 이상>' })
  @IsOptional()
  @IsString()
  @IsPasswordPolicy()
  password?: string;
}
