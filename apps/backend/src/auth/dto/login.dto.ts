import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { NormalizeEmail } from './email.transform.js';

export class LoginDto {
  @ApiProperty({ example: 'patient01.demo@example.test' })
  @NormalizeEmail()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  /** 로그인에서는 정책 대신 길이 상한만 확인한다(기존 비밀번호 호환, 과도한 입력 차단) */
  @ApiProperty({ example: '<사용자 비밀번호>' })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  password!: string;
}
