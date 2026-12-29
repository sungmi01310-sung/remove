import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsIn, MaxLength } from 'class-validator';
import { NormalizeEmail } from './email.transform.js';

export class CreateInvitationDto {
  @ApiProperty({ example: 'new.therapist@example.test' })
  @NormalizeEmail()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ enum: ['THERAPIST'], description: '현재 THERAPIST만 발급 가능' })
  @IsIn(['THERAPIST'])
  role!: 'THERAPIST';
}
