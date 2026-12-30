import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class CreateLiveSessionDto {
  @ApiProperty({ description: '운동·측면·촬영 방향이 지정된 진행 중 POSE_CAPTURE 기록(본인이 만든 기록만)', format: 'uuid' })
  @IsUUID()
  motionSessionId!: string;
}

export class StopLiveSessionDto {
  @ApiPropertyOptional({ description: '담당 치료사만: 종료와 함께 STEP 10 확정 분석(MOTION_ANALYSIS) 요청. 기록(POSE_CAPTURE)이 완료되어 있어야 한다' })
  @IsOptional()
  @IsBoolean()
  requestFinalAnalysis?: boolean;
}
