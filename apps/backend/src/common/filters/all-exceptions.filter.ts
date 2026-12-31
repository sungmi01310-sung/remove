import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger, type ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ApiFailure, ErrorCode } from '@remove/shared-types';
import { AppException } from '../errors/app-exception.js';

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'AUTH_UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'AUTH_FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'RESOURCE_CONFLICT',
  [HttpStatus.METHOD_NOT_ALLOWED]: 'METHOD_NOT_ALLOWED',
  [HttpStatus.REQUEST_TIMEOUT]: 'REQUEST_TIMEOUT',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  [HttpStatus.GATEWAY_TIMEOUT]: 'REQUEST_TIMEOUT',
};

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: '요청 값이 올바르지 않습니다.',
  UNAUTHORIZED: '인증이 필요합니다.',
  FORBIDDEN: '이 작업을 수행할 권한이 없습니다.',
  NOT_FOUND: '요청한 리소스를 찾을 수 없습니다.',
  METHOD_NOT_ALLOWED: '허용되지 않은 요청 방식입니다.',
  PAYLOAD_TOO_LARGE: '요청 크기가 허용 범위를 초과했습니다.',
  TOO_MANY_REQUESTS: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
  INTERNAL_SERVER_ERROR: '서버 내부 오류가 발생했습니다.',
  SERVICE_UNAVAILABLE: '서비스를 일시적으로 사용할 수 없습니다.',
  AI_SERVER_UNAVAILABLE: 'AI 서버를 일시적으로 사용할 수 없습니다.',
  REQUEST_TIMEOUT: '요청 처리 시간이 초과되었습니다.',
  AUTH_INVALID_CREDENTIALS: '이메일 또는 비밀번호를 확인해주세요.',
  AUTH_UNAUTHORIZED: '로그인이 필요합니다.',
  AUTH_TOKEN_EXPIRED: '로그인 시간이 만료되었습니다.',
  AUTH_SESSION_REVOKED: '세션이 종료되었습니다. 다시 로그인해주세요.',
  AUTH_REFRESH_INVALID: '세션을 갱신할 수 없습니다. 다시 로그인해주세요.',
  AUTH_REFRESH_REUSED: '보안을 위해 세션이 종료되었습니다. 다시 로그인해주세요.',
  AUTH_ACCOUNT_INACTIVE: '이용할 수 없는 계정입니다.',
  AUTH_FORBIDDEN: '이 작업을 수행할 권한이 없습니다.',
  AUTH_ROLE_FORBIDDEN: '현재 역할로는 접근할 수 없습니다.',
  AUTH_ORGANIZATION_FORBIDDEN: '소속 기관의 데이터만 접근할 수 있습니다.',
  AUTH_PATIENT_ACCESS_DENIED: '요청한 리소스를 찾을 수 없습니다.',
  AUTH_CSRF_INVALID: '요청을 확인할 수 없습니다.',
  AUTH_RATE_LIMITED: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.',
  AUTH_INVITATION_INVALID: '유효하지 않거나 만료된 초대입니다.',
  AUTH_EMAIL_TAKEN: '이미 가입된 이메일입니다.',
  AUTH_REGISTRATION_DISABLED: '현재 공개 회원가입을 이용할 수 없습니다.',
  RESOURCE_NOT_FOUND: '요청한 리소스를 찾을 수 없습니다.',
  RESOURCE_CONFLICT: '다른 사용자가 먼저 변경했습니다. 최신 정보를 불러온 뒤 다시 시도해주세요.',
  INVALID_STATE_TRANSITION: '현재 상태에서는 이 작업을 할 수 없습니다.',
  PATIENT_INACTIVE: '현재 관리 상태의 환자에게는 이 작업을 할 수 없습니다.',
  PATIENT_CODE_TAKEN: '이미 사용 중인 환자 코드입니다.',
  CARE_ASSIGNMENT_EXISTS: '이미 담당 중인 치료사입니다.',
  CARE_ASSIGNMENT_INVALID: '담당 관계를 설정할 수 없습니다.',
  REHAB_PLAN_INVALID_TRANSITION: '현재 프로그램 상태에서는 이 작업을 할 수 없습니다.',
  REHAB_PLAN_VERSION_CONFLICT: '다른 사용자가 프로그램을 먼저 수정했습니다. 최신 내용을 확인해주세요.',
  REHAB_PLAN_NOT_READY: '프로그램을 활성화하기 위한 조건이 충족되지 않았습니다.',
  EXERCISE_NOT_AVAILABLE: '사용할 수 없는 운동 콘텐츠입니다.',
  EXERCISE_SCHEDULE_NOT_AVAILABLE: '지금 수행할 수 없는 운동 일정입니다.',
  EXERCISE_SESSION_INVALID: '운동 세션 요청이 올바르지 않습니다.',
  EXERCISE_SESSION_ALREADY_COMPLETED: '이미 종료된 운동 세션입니다.',
  EXERCISE_DUPLICATE_REQUEST: '이미 처리된 요청입니다.',
  CONSENT_REQUIRED: '이 기능을 사용하려면 동의가 필요합니다.',
  FEATURE_DISABLED: '현재 환경에서 사용할 수 없는 기능입니다.',
  IDEMPOTENCY_KEY_REUSED: '같은 Idempotency-Key가 다른 요청에 이미 사용되었습니다.',
  AI_ENGINE_UNAVAILABLE: '요청한 AI 분석 기능은 아직 사용할 수 없습니다.',
  AI_JOB_NOT_CANCELLABLE: '이미 종료된 작업은 취소할 수 없습니다.',
  AI_RESULT_NOT_READY: '분석 결과가 아직 준비되지 않았습니다.',
  FILE_TYPE_NOT_ALLOWED: '허용되지 않은 파일 형식입니다.',
  FILE_TOO_LARGE: '파일 크기가 허용 범위를 초과했습니다.',
  FILE_UPLOAD_INVALID: '업로드된 파일을 확인할 수 없습니다.',
  FILE_NOT_READY: '파일이 아직 사용할 수 있는 상태가 아닙니다.',
  STORAGE_UNAVAILABLE: '파일 저장소를 일시적으로 사용할 수 없습니다.',
  POSE_SESSION_NOT_ACTIVE: '기록 중인 분석 세션이 아닙니다.',
  POSE_SESSION_LIMIT: '동시에 진행할 수 있는 분석 세션 수를 초과했습니다.',
  POSE_BATCH_INVALID: '좌표 데이터 형식이 올바르지 않습니다.',
  POSE_BATCH_CONFLICT: '같은 배치 ID로 다른 좌표 데이터가 전송되었습니다.',
  POSE_BATCH_OUT_OF_ORDER: '좌표 배치 순서가 올바르지 않습니다.',
  POSE_BATCHES_INCOMPLETE: '아직 저장되지 않은 좌표 배치가 있습니다.',
  POSE_MODEL_UNVERIFIED: '확인되지 않은 모델 정보입니다.',
  POSTURE_SESSION_NOT_ANALYZABLE: '자세 분석에 사용할 수 없는 기록입니다.',
  POSTURE_REVIEW_REQUIRED: '치료사 검토가 끝난 결과만 공개할 수 있습니다.',
  POSTURE_ALREADY_PUBLISHED: '이미 공개된 결과입니다.',
  EXERCISE_SESSION_NOT_ANALYZABLE: '운동 동작 분석에 사용할 수 없는 기록입니다.',
  EXERCISE_ANALYSIS_NOT_SUPPORTED: '이 운동·측면·촬영 방향 조합은 동작 분석을 지원하지 않습니다.',
  EXERCISE_REVIEW_REQUIRED: '치료사 검토 후에 공개할 수 있습니다.',
  EXERCISE_ALREADY_PUBLISHED: '이미 공개된 결과입니다.',
  EXERCISE_TIME_SERIES_UNAVAILABLE: '분석 시계열을 불러올 수 없습니다.',
  CLASSIFICATION_SESSION_NOT_ANALYZABLE: '운동 분류에 사용할 수 없는 기록입니다.',
  MODEL_UNAVAILABLE: '운동 분류 모델을 사용할 수 없습니다.',
  CLASSIFICATION_REVIEW_REQUIRED: '검토를 완료한 분류 결과만 공개할 수 있습니다.',
  CLASSIFICATION_ALREADY_PUBLISHED: '이미 공개된 분류 결과입니다.',
  GAIT_SESSION_NOT_ANALYZABLE: '보행 분석에 사용할 수 없는 기록입니다.',
  GAIT_PROTOCOL_NOT_SET: '보행 촬영 프로토콜(진행 방향·보행 모드)이 기록되지 않은 세션입니다.',
  GAIT_REVIEW_REQUIRED: '검토를 마친 보행 분석 결과만 공개할 수 있습니다.',
  GAIT_ALREADY_PUBLISHED: '이미 공개된 보행 분석 결과입니다.',
  GAIT_TIME_SERIES_UNAVAILABLE: '보행 분석 시계열을 불러올 수 없습니다.',
  LIVE_ANALYSIS_DISABLED: '실시간 분석 기능이 비활성화되어 있습니다.',
  LIVE_SESSION_NOT_ELIGIBLE: '이 기록은 실시간 분석에 사용할 수 없습니다.',
  LIVE_SESSION_NOT_ACTIVE: '진행 중인 실시간 분석 세션이 아닙니다.',
  LIVE_STORE_UNAVAILABLE: '실시간 세션 저장소에 연결할 수 없습니다. 잠시 후 다시 시도해주세요.',
  NOTE_GENERATION_DISABLED: '치료 일지 초안 생성이 비활성화되어 있습니다.',
  NOTE_GENERATION_IN_PROGRESS: '이 전사본으로 진행 중인 치료 일지 초안 생성 작업이 있습니다.',
  NOTE_REVISION_CONFLICT: '다른 사용자가 먼저 일지를 수정했습니다. 최신 내용을 확인한 뒤 다시 시도해주세요.',
  NOTE_MOCK_NOT_APPROVABLE: 'Mock(테스트) 출력은 확정할 수 없습니다.',
  NOTE_ALREADY_FINALIZED: '이미 확정되었거나 반려된 일지는 변경할 수 없습니다.',
  NOTE_INVALID_SECTIONS: '일지 섹션 형식이 올바르지 않습니다.',
  KNOWLEDGE_PERMISSION_REQUIRED: '지식 문서를 관리할 권한이 없습니다.',
  KNOWLEDGE_VERSION_NOT_READY: '아직 공개할 수 없는 문서 버전입니다.',
  KNOWLEDGE_QUESTION_REJECTED: '질문에 개인을 식별할 수 있는 정보가 있습니다.',
  KNOWLEDGE_RATE_LIMITED: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  KNOWLEDGE_BUSY: '기관에서 진행 중인 작업이 많습니다.',
  KNOWLEDGE_SEARCH_UNAVAILABLE: '지식 검색을 일시적으로 사용할 수 없습니다.',
  AGENT_REQUEST_REJECTED: '처리할 수 없는 요청입니다.',
  AGENT_RATE_LIMITED: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  AGENT_BUSY: '진행 중인 작업이 많습니다. 끝난 뒤 다시 시도해 주세요.',
  AGENT_THREAD_CLOSED: '종료되었거나 만료된 대화입니다.',
  AGENT_RUN_IN_PROGRESS: '이 대화에서 진행 중인 작업이 있습니다.',
  AGENT_INVALID_STATE: '지금 상태에서는 처리할 수 없습니다.',
  AGENT_REVIEW_CONFLICT: '초안이 바뀌었습니다. 최신 초안을 확인해 주세요.',
  AGENT_EVIDENCE_STALE: '초안의 근거 기록이 바뀌었습니다.',
  AGENT_RUN_CANCELLED: '취소되었거나 끝난 실행입니다.',
  AGENT_CONTEXT_INVALID: '실행 권한을 확인할 수 없습니다.',
  AGENT_CONSENT_REVOKED: '필요한 동의가 없거나 바뀌었습니다.',
  AGENT_TOOL_ACCESS_DENIED: '이 실행에서 사용할 수 없는 조회입니다.',
  AGENT_TOOL_NOT_FOUND: '등록되지 않은 조회입니다.',
  AGENT_TOOL_ARGUMENT_INVALID: '조회 조건이 올바르지 않습니다.',
  AGENT_TOOL_FAILED: '조회에 실패했습니다.',
  REPORT_NO_DATA: '리포트에 넣을 확정된 기록이 없습니다.',
  REPORT_INVALID_STATE: '지금 상태에서는 처리할 수 없습니다.',
  REPORT_REVIEW_CONFLICT: '리포트 내용이 바뀌었습니다. 최신 내용을 확인해 주세요.',
  REPORT_SOURCE_CHANGED: '리포트의 근거 기록이 바뀌었습니다.',
  REPORT_SOURCE_WITHDRAWN: '근거 기록이나 동의가 바뀌어 볼 수 없는 리포트입니다.',
  REPORT_NOT_READY: '아직 PDF가 준비되지 않았습니다.',
  REPORT_FILE_UNAVAILABLE: '리포트 파일을 불러올 수 없습니다.',
};

/**
 * 전역 예외 필터: 모든 오류를 { success:false, error:{code,message,details?}, requestId } 형식으로 변환한다.
 * - 예상하지 못한 오류는 500 + 일반 메시지로 응답하고, 상세(스택)는 서버 로그에만 남긴다.
 * - Nest 기본 메시지(예: "Cannot GET /path")는 사용자에게 그대로 노출하지 않는다.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = req.requestId ?? 'unknown';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL_SERVER_ERROR';
    let message = DEFAULT_MESSAGES.INTERNAL_SERVER_ERROR;
    let details: ApiFailure['error']['details'];

    if (exception instanceof AppException) {
      status = exception.getStatus();
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'VALIDATION_ERROR');
      message = DEFAULT_MESSAGES[code];
      // body-parser의 JSON 파싱 실패 등은 400으로 들어오며 메시지는 일반화한다.
    }

    if (status >= 500) {
      this.logger.error(
        {
          message: 'unhandled_exception',
          requestId,
          code,
          errorName: exception instanceof Error ? exception.name : typeof exception,
          errorMessage: exception instanceof Error ? exception.message : undefined,
        },
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const body: ApiFailure = {
      success: false,
      error: { code, message, ...(details && details.length > 0 ? { details } : {}) },
      requestId,
    };
    res.status(status).json(body);
  }
}
