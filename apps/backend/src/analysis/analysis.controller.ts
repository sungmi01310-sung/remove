import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_COOKIE, type AnalysisListResponse } from '@remove/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { RequestId } from '../common/decorators/request-id.decorator.js';

/**
 * AI 분석 결과 조회 경계(STEP 08~12 연결 예정). 현재 실제 분석 연동이 없으므로 결과를 만들지 않고
 * integrationStatus=NOT_CONNECTED와 빈 목록을 반환한다(임의 점수·random 값 생성 금지).
 * STEP 03 Seed의 합성(synthetic) 측정 데이터는 이 API로 분석 결과처럼 노출하지 않는다.
 */
@ApiTags('Patients')
@ApiCookieAuth(AUTH_COOKIE.access)
@Controller()
export class AnalysisController {
  constructor(private readonly policy: PatientAccessPolicy) {}

  @Get('patients/:patientId/analyses')
  @Roles('THERAPIST', 'PATIENT')
  @ApiOperation({ summary: 'AI 분석 결과(연동 예정)', description: '현재 항상 { integrationStatus: NOT_CONNECTED, items: [] }. 향후 환자에게는 치료사가 검토·공개한 결과만 반환.' })
  async list(@CurrentUser() ctx: AuthContext, @Param('patientId', new ParseUUIDPipe()) patientId: string, @RequestId() rid?: string): Promise<AnalysisListResponse> {
    await this.policy.assert(ctx, patientId, 'VIEW_ANALYSIS', rid);
    return { integrationStatus: 'NOT_CONNECTED', items: [] };
  }
}
