import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, ValidateBy, type ValidationOptions } from 'class-validator';
import { isDateOnly } from '../time/dates.js';

/** 'YYYY-MM-DD' 실제 달력 날짜(2027-02-30 같은 값 거부) */
export function IsDateOnly(options?: ValidationOptions) {
  return applyDecorators(
    Matches(/^\d{4}-\d{2}-\d{2}$/, options),
    ValidateBy({ name: 'isDateOnly', validator: { validate: (v: unknown) => typeof v === 'string' && isDateOnly(v) } }, options),
  );
}

/** 앞뒤 공백 제거, 빈 문자열은 null */
export const TrimToNull = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value));
export const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

/** 멱등성 키(클라이언트 생성 UUID 등) */
export function IsClientRequestId() {
  return applyDecorators(IsString(), Matches(/^[A-Za-z0-9_-]{8,100}$/), MaxLength(100));
}
