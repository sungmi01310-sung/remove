import { HttpStatus } from '@nestjs/common';
import type { ApiErrorBody } from '@remove/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { AppException } from './app-exception.js';

type Details = ApiErrorBody['details'];

/**
 * STEP 06 도메인 예외. 환자 리소스의 '없음/권한 없음'은 존재 여부를 숨기기 위해 AuthErrors.notFound()(404)를 쓴다.
 * 메시지에는 환자 정보·입력값을 넣지 않는다.
 */
export const DomainErrors = {
  conflict: (message = '다른 사용자가 먼저 변경했습니다. 최신 정보를 불러온 뒤 다시 시도해주세요.') =>
    new AppException('RESOURCE_CONFLICT', message, HttpStatus.CONFLICT),
  invalidState: (message = '현재 상태에서는 이 작업을 할 수 없습니다.', details?: Details) =>
    new AppException('INVALID_STATE_TRANSITION', message, HttpStatus.CONFLICT, details),
  patientInactive: () => new AppException('PATIENT_INACTIVE', '현재 관리 상태의 환자에게는 이 작업을 할 수 없습니다.', HttpStatus.CONFLICT),
  patientCodeTaken: () =>
    new AppException('PATIENT_CODE_TAKEN', '이미 사용 중인 환자 코드입니다.', HttpStatus.CONFLICT, [{ field: 'patientCode', reason: 'taken' }]),
  assignmentExists: () => new AppException('CARE_ASSIGNMENT_EXISTS', '이미 담당 중인 치료사입니다.', HttpStatus.CONFLICT),
  assignmentInvalid: (message = '담당 관계를 설정할 수 없습니다.', details?: Details) =>
    new AppException('CARE_ASSIGNMENT_INVALID', message, HttpStatus.UNPROCESSABLE_ENTITY, details),
  planTransition: (from: string, action: string) =>
    new AppException('REHAB_PLAN_INVALID_TRANSITION', '현재 프로그램 상태에서는 이 작업을 할 수 없습니다.', HttpStatus.CONFLICT, [
      { field: 'status', reason: `${from}:${action}` },
    ]),
  planVersionConflict: () =>
    new AppException('REHAB_PLAN_VERSION_CONFLICT', '다른 사용자가 프로그램을 먼저 수정했습니다. 최신 내용을 확인해주세요.', HttpStatus.CONFLICT),
  planNotReady: (details: Details) =>
    new AppException('REHAB_PLAN_NOT_READY', '프로그램을 활성화하기 위한 조건이 충족되지 않았습니다.', HttpStatus.UNPROCESSABLE_ENTITY, details),
  exerciseNotAvailable: (details?: Details) => new AppException('EXERCISE_NOT_AVAILABLE', '사용할 수 없는 운동 콘텐츠입니다.', HttpStatus.UNPROCESSABLE_ENTITY, details),
  scheduleNotAvailable: (reason: string) =>
    new AppException('EXERCISE_SCHEDULE_NOT_AVAILABLE', '지금 수행할 수 없는 운동 일정입니다.', HttpStatus.CONFLICT, [{ field: 'exerciseScheduleId', reason }]),
  sessionInvalid: (reason: string, field = 'request') =>
    new AppException('EXERCISE_SESSION_INVALID', '운동 세션 요청이 올바르지 않습니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field, reason }]),
  sessionClosed: () => new AppException('EXERCISE_SESSION_ALREADY_COMPLETED', '이미 종료된 운동 세션입니다.', HttpStatus.CONFLICT),
  duplicateRequest: () => new AppException('EXERCISE_DUPLICATE_REQUEST', '이미 처리된 요청입니다.', HttpStatus.CONFLICT),
  validation: (field: string, reason: string, message = '요청 값이 올바르지 않습니다.') =>
    new AppException('VALIDATION_ERROR', message, HttpStatus.BAD_REQUEST, [{ field, reason }]),
  consentRequired: (consentType: string) =>
    new AppException('CONSENT_REQUIRED', '이 기능을 사용하려면 동의가 필요합니다.', HttpStatus.FORBIDDEN, [{ field: 'consentType', reason: consentType }]),
};

export const isUniqueViolation = (e: unknown, constraint?: string) =>
  e instanceof Prisma.PrismaClientKnownRequestError &&
  e.code === 'P2002' &&
  (!constraint || JSON.stringify(e.meta ?? {}).includes(constraint));

/** DB 트리거·CHECK가 거부한 경우(REMOVE_ 코드) — 서비스 검증을 우회한 동시 요청 등의 최종 방어선 */
export function isDbGuardViolation(e: unknown, code?: string): boolean {
  const text = e instanceof Error ? e.message : '';
  return /check constraint|REMOVE_|violates check/i.test(text) && (!code || text.includes(code));
}
