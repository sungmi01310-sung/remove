import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/errors/app-exception.js';

export const KnowledgeErrors = {
  permissionRequired: () => new AppException('KNOWLEDGE_PERMISSION_REQUIRED', '지식 문서를 관리할 권한이 없습니다. 기관 관리자에게 요청해 주세요.', HttpStatus.FORBIDDEN),
  versionNotReady: (reason: string, message = '아직 공개할 수 없는 문서 버전입니다.') =>
    new AppException('KNOWLEDGE_VERSION_NOT_READY', message, HttpStatus.CONFLICT, [{ field: 'version', reason }]),
  questionRejected: (reason: string) =>
    new AppException('KNOWLEDGE_QUESTION_REJECTED', '질문에 개인을 식별할 수 있는 정보가 있습니다. 지운 뒤 다시 입력해 주세요.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'question', reason }]),
  rateLimited: () => new AppException('KNOWLEDGE_RATE_LIMITED', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', HttpStatus.TOO_MANY_REQUESTS),
  busy: () => new AppException('KNOWLEDGE_BUSY', '기관에서 진행 중인 작업이 많습니다. 끝난 뒤 다시 시도해 주세요.', HttpStatus.TOO_MANY_REQUESTS),
  searchUnavailable: (reason: string) =>
    new AppException('KNOWLEDGE_SEARCH_UNAVAILABLE', '지식 검색을 일시적으로 사용할 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE, [{ field: 'search', reason }]),
};
