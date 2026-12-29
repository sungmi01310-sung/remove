import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsEmail, IsString, Length, MaxLength } from 'class-validator';
import { PASSWORD_POLICY } from '@remove/shared-types';
import { NormalizeEmail, TrimString } from './email.transform.js';
import { IsPasswordPolicy } from './password-policy.validator.js';

/**
 * 공개 회원가입(환자 계정). role·organizationId·status 같은 필드를 보내면 400(VALIDATION_ERROR)으로 거부된다
 * (전역 ValidationPipe forbidNonWhitelisted). 역할·기관은 서버가 결정한다.
 */
export class RegisterDto {
  @ApiProperty({ example: '테스트 사용자', minLength: 2, maxLength: 50 })
  @TrimString()
  @IsString()
  @Length(2, 50)
  name!: string;

  @ApiProperty({ example: 'patient@example.test', maxLength: 254 })
  @NormalizeEmail()
  @IsEmail({}, { message: 'email' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({ description: `${PASSWORD_POLICY.minLength}~${PASSWORD_POLICY.maxLength}자. 문자 종류 조합은 강제하지 않음`, example: '<사용자 비밀번호>' })
  @IsString()
  @IsPasswordPolicy()
  password!: string;

  @ApiProperty({ description: '서비스 이용약관(시연용 문서) 동의 — true만 허용', example: true })
  @Equals(true)
  agreeToTerms!: true;

  @ApiProperty({ description: '개인정보 처리 안내(시연용 문서) 동의 — true만 허용', example: true })
  @Equals(true)
  agreeToPrivacy!: true;
}
