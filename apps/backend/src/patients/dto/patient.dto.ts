import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { MAX_PAGE_LIMIT, PATIENT_SORT_FIELDS, PATIENT_STATUSES } from '@remove/shared-types';
import type { PatientSortField, PatientStatus } from '@remove/shared-types';
import { NormalizeEmail } from '../../auth/dto/email.transform.js';
import { Trim } from '../../common/validation/decorators.js';

export const PATIENT_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/;

export class ListPatientsQuery {
  @ApiPropertyOptional({ description: '이름(표시 이름) 또는 환자 코드 검색' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(60)
  search?: string;

  @ApiPropertyOptional({ enum: PATIENT_STATUSES })
  @IsOptional()
  @IsIn(PATIENT_STATUSES)
  status?: PatientStatus;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'NONE'], description: 'THERAPIST 전용: 진행 중(ACTIVE/PAUSED) 프로그램 유무' })
  @IsOptional()
  @IsIn(['ACTIVE', 'NONE'])
  planStatus?: 'ACTIVE' | 'NONE';

  @ApiPropertyOptional({ enum: PATIENT_SORT_FIELDS, default: 'registeredAt' })
  @IsOptional()
  @IsIn(PATIENT_SORT_FIELDS)
  sortBy?: PatientSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number;
}

export class RegisterPatientDto {
  @ApiProperty({ example: 'new.patient@example.test', description: '초대 대상 이메일. 기존 계정이어도 강제 연결하지 않는다(본인 로그인 후 수락).' })
  @NormalizeEmail()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: '환자 D01', description: '기관 내 표시 이름(가명 권장, 실명 불필요)' })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  displayName!: string;

  @ApiProperty({ example: 'DEMO-P-031', description: '기관 내 유일' })
  @Trim()
  @Matches(PATIENT_CODE_RE)
  patientCode!: string;

  @ApiPropertyOptional({ example: 1980, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2100)
  birthYear?: number | null;
}

export class UpdatePatientDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  displayName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @Matches(PATIENT_CODE_RE)
  patientCode?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2100)
  birthYear?: number | null;
}

export class UpdatePatientStatusDto {
  @ApiProperty({ enum: PATIENT_STATUSES })
  @IsIn(PATIENT_STATUSES)
  status!: PatientStatus;

  @ApiPropertyOptional({ description: '사유 코드(대문자·밑줄, 자유 서술 임상 내용 금지)', example: 'DISCHARGED_BY_CLINIC' })
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_]{1,39}$/)
  reasonCode?: string;
}

export class TimelineQuery {
  @ApiPropertyOptional({ description: '이 시각 이전 이벤트(커서, ISO 8601)' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/)
  before?: string;

  @ApiPropertyOptional({ default: 30, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
