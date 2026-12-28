import type { LoggerService, LogLevel } from '@nestjs/common';
import { redact } from './redact.js';

type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * 구조화(JSON Lines) 로거. 한 줄에 하나의 JSON 객체를 stdout/stderr로 출력한다.
 * 공통 필드: timestamp, service, level, context, message (+ requestId, method, path, statusCode, durationMs ...)
 * 객체 필드는 redact()로 민감 키를 마스킹한다. Request Body는 기록하지 않는다.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly service = 'remove-backend',
    private minLevel: Level = 'info',
    private readonly write: (line: string, level: Level) => void = (line, level) =>
      (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(`${line}\n`),
  ) {}

  setMinLevel(level: Level) {
    this.minLevel = level;
  }

  log(message: unknown, ...optional: unknown[]) {
    this.emit('info', message, optional);
  }
  error(message: unknown, ...optional: unknown[]) {
    this.emit('error', message, optional);
  }
  warn(message: unknown, ...optional: unknown[]) {
    this.emit('warn', message, optional);
  }
  debug(message: unknown, ...optional: unknown[]) {
    this.emit('debug', message, optional);
  }
  verbose(message: unknown, ...optional: unknown[]) {
    this.emit('debug', message, optional);
  }
  fatal(message: unknown, ...optional: unknown[]) {
    this.emit('error', message, optional);
  }
  setLogLevels(_levels: LogLevel[]) {
    /* 레벨은 LOG_LEVEL 환경변수로 관리한다. */
  }

  private emit(level: Level, message: unknown, optional: unknown[]) {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.minLevel]) return;

    // Nest 규약: 마지막 문자열 인자는 context, error()의 두 번째 인자는 stack일 수 있다.
    const params = [...optional];
    const context = typeof params.at(-1) === 'string' ? (params.pop() as string) : undefined;

    const entry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      service: this.service,
      level,
      ...(context ? { context } : {}),
    };

    if (message && typeof message === 'object' && !(message instanceof Error)) {
      Object.assign(entry, redact(message) as Record<string, unknown>);
    } else {
      entry.message = message instanceof Error ? message.message : String(message);
    }

    for (const param of params) {
      if (typeof param === 'string' && level === 'error') entry.stack = param;
      else if (param && typeof param === 'object') Object.assign(entry, redact(param) as Record<string, unknown>);
    }

    this.write(JSON.stringify(entry), level);
  }
}
