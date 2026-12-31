import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/errors/app-exception.js';
import { AGENT_ERROR_MESSAGES } from './agent.constants.js';

const { FORBIDDEN, CONFLICT, NOT_FOUND, BAD_REQUEST, TOO_MANY_REQUESTS, UNPROCESSABLE_ENTITY, SERVICE_UNAVAILABLE } = HttpStatus;

export const AgentErrors = {
  requestRejected: (reason: string) =>
    new AppException('AGENT_REQUEST_REJECTED', '요청에 개인을 식별할 수 있는 정보가 있습니다. 지운 뒤 다시 입력해 주세요.', UNPROCESSABLE_ENTITY, [{ field: 'request', reason }]),
  rateLimited: () => new AppException('AGENT_RATE_LIMITED', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', TOO_MANY_REQUESTS),
  busy: () => new AppException('AGENT_BUSY', '진행 중인 작업이 많습니다. 끝난 뒤 다시 시도해 주세요.', TOO_MANY_REQUESTS),
  threadClosed: () => new AppException('AGENT_THREAD_CLOSED', '종료되었거나 만료된 대화입니다. 새 대화를 시작해 주세요.', CONFLICT),
  runInProgress: () => new AppException('AGENT_RUN_IN_PROGRESS', '이 대화에서 진행 중이거나 검토를 기다리는 작업이 있습니다.', CONFLICT),
  invalidState: (status: string) => new AppException('AGENT_INVALID_STATE', '지금 상태에서는 처리할 수 없습니다. 화면을 새로고침해 주세요.', CONFLICT, [{ field: 'status', reason: status }]),
  reviewConflict: () => new AppException('AGENT_REVIEW_CONFLICT', '초안이 바뀌었습니다. 최신 초안을 확인한 뒤 다시 결정해 주세요.', CONFLICT),
  evidenceStale: (count: number) =>
    new AppException('AGENT_EVIDENCE_STALE', '초안을 만든 뒤 근거 기록이 바뀌었습니다. 수정 요청으로 최신 기록을 다시 조회해 주세요.', CONFLICT, [{ field: 'evidence', reason: `changed_${count}` }]),
  // ── Gateway(AI 서버가 받는 응답) ──
  cancelled: () => new AppException('AGENT_RUN_CANCELLED', AGENT_ERROR_MESSAGES.AGENT_RUN_CANCELLED!, CONFLICT),
  contextInvalid: () => new AppException('AGENT_CONTEXT_INVALID', '실행 권한을 확인할 수 없습니다.', FORBIDDEN),
  consentRevoked: () => new AppException('AGENT_CONSENT_REVOKED', '필요한 동의가 없거나 바뀌었습니다.', FORBIDDEN),
  toolDenied: () => new AppException('AGENT_TOOL_ACCESS_DENIED', '이 실행에서 사용할 수 없는 조회입니다.', FORBIDDEN),
  toolNotFound: () => new AppException('AGENT_TOOL_NOT_FOUND', '등록되지 않은 조회입니다.', NOT_FOUND),
  argumentInvalid: (field = 'arguments') => new AppException('AGENT_TOOL_ARGUMENT_INVALID', '조회 조건이 올바르지 않습니다.', BAD_REQUEST, [{ field, reason: 'invalid' }]),
  toolUnavailable: () => new AppException('AGENT_TOOL_FAILED', '조회를 일시적으로 처리할 수 없습니다.', SERVICE_UNAVAILABLE),
};
