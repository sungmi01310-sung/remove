import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

export class CreateCareAssignmentDto {
  @ApiProperty({ description: '같은 기관의 활성 치료사 ID' })
  @IsUUID()
  therapistId!: string;

  @ApiPropertyOptional({ description: '담당자 변경: 이 활성 배정을 같은 트랜잭션에서 종료(REASSIGNED)' })
  @IsOptional()
  @IsUUID()
  replaceAssignmentId?: string;
}

export class EndCareAssignmentDto {
  @ApiPropertyOptional({ example: 'ADMIN_ENDED', description: '종료 사유 코드(대문자·밑줄)' })
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_]{1,39}$/)
  reasonCode?: string;
}
