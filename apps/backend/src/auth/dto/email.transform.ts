import { Transform } from 'class-transformer';

/** 이메일 정규화: 앞뒤 공백 제거 + 소문자 (DB CHECK users_email_normalized_chk 와 같은 규칙) */
export const NormalizeEmail = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));
export const TrimString = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
