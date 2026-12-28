/** 로그에 남기면 안 되는 키(대소문자 무시, 부분 일치). docs/08 §4.4 */
const SENSITIVE_KEY_PATTERN =
  /(pass(word)?|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key|database[-_]?url|connection(string)?|dsn|session|jwt)/i;

const MAX_DEPTH = 6;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[Truncated]';
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, inner]) => [
        key,
        SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : redact(inner, depth + 1),
      ]),
    );
  }
  return value;
}
