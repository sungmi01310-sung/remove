import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/errors/app-exception.js';

/** STEP 07 AI 작업·파일 오류. 메시지에는 입력값·내부 주소·스택을 넣지 않는다. */
export const AiJobErrors = {
  featureDisabled: () => new AppException('FEATURE_DISABLED', '현재 환경에서 사용할 수 없는 기능입니다.', HttpStatus.NOT_FOUND),
  idempotencyReused: () =>
    new AppException('IDEMPOTENCY_KEY_REUSED', '같은 Idempotency-Key가 다른 요청에 이미 사용되었습니다.', HttpStatus.CONFLICT, [
      { field: 'Idempotency-Key', reason: 'reused_with_different_payload' },
    ]),
  invalidIdempotencyKey: () =>
    new AppException('VALIDATION_ERROR', '요청 값이 올바르지 않습니다.', HttpStatus.BAD_REQUEST, [{ field: 'Idempotency-Key', reason: 'pattern' }]),
  engineUnavailable: (analysisType: string) =>
    new AppException('AI_ENGINE_UNAVAILABLE', '요청한 AI 분석 기능은 아직 사용할 수 없습니다.', HttpStatus.UNPROCESSABLE_ENTITY, [
      { field: 'analysisType', reason: analysisType },
    ]),
  notCancellable: () => new AppException('AI_JOB_NOT_CANCELLABLE', '이미 종료된 작업은 취소할 수 없습니다.', HttpStatus.CONFLICT),
  resultNotReady: () => new AppException('AI_RESULT_NOT_READY', '분석 결과가 아직 준비되지 않았습니다.', HttpStatus.CONFLICT),
  aiServerUnavailable: () => new AppException('AI_SERVER_UNAVAILABLE', 'AI 서버를 일시적으로 사용할 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE),
  fileTypeNotAllowed: () => new AppException('FILE_TYPE_NOT_ALLOWED', '허용되지 않은 파일 형식입니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'mimeType', reason: 'not_allowed' }]),
  fileTooLarge: (max: number) =>
    new AppException('FILE_TOO_LARGE', '파일 크기가 허용 범위를 초과했습니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'sizeBytes', reason: `max_${max}` }]),
  fileUploadInvalid: (reason: string) =>
    new AppException('FILE_UPLOAD_INVALID', '업로드된 파일을 확인할 수 없습니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'file', reason }]),
  fileNotReady: () => new AppException('FILE_NOT_READY', '파일이 아직 사용할 수 있는 상태가 아닙니다.', HttpStatus.CONFLICT),
  storageUnavailable: () => new AppException('STORAGE_UNAVAILABLE', '파일 저장소를 일시적으로 사용할 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE),
};
