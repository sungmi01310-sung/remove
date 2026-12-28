import { HttpStatus, ValidationPipe, type ValidationError } from '@nestjs/common';
import { AppException } from './errors/app-exception.js';

function flatten(errors: ValidationError[], parent = ''): Array<{ field: string; reason: string }> {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const own = Object.keys(error.constraints ?? {}).map((rule) => ({ field, reason: rule }));
    return [...own, ...flatten(error.children ?? [], field)];
  });
}

/**
 * 전역 ValidationPipe
 * - whitelist: DTO에 없는 속성 제거 / forbidNonWhitelisted: 허용되지 않은 속성이 있으면 400
 * - transform: DTO 클래스로 변환
 * - 오류 상세에는 필드명과 규칙만 포함하고 입력값은 포함하지 않는다.
 */
export function createValidationPipe() {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    validationError: { target: false, value: false },
    exceptionFactory: (errors) =>
      new AppException('VALIDATION_ERROR', '요청 값이 올바르지 않습니다.', HttpStatus.BAD_REQUEST, flatten(errors)),
  });
}
