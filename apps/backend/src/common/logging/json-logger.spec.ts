import { JsonLogger } from './json-logger.js';
import { redact } from './redact.js';

describe('redact', () => {
  it('민감 키를 마스킹하고 나머지는 유지한다', () => {
    expect(
      redact({
        password: 'pw',
        headers: { authorization: 'Bearer x', 'x-request-id': 'r1' },
        apiKey: 'k',
        DATABASE_URL: 'postgresql://u:p@h/db',
        nested: [{ token: 't', ok: 1 }],
      }),
    ).toEqual({
      password: '[REDACTED]',
      headers: { authorization: '[REDACTED]', 'x-request-id': 'r1' },
      apiKey: '[REDACTED]',
      DATABASE_URL: '[REDACTED]',
      nested: [{ token: '[REDACTED]', ok: 1 }],
    });
  });
});

describe('JsonLogger', () => {
  it('JSON 한 줄에 timestamp/service/level/context를 포함하고 민감 키를 마스킹한다', () => {
    const lines: string[] = [];
    const logger = new JsonLogger('remove-backend', 'info', (line) => lines.push(line));

    logger.log({ message: 'http_request', requestId: 'r1', statusCode: 200, authorization: 'Bearer abc' }, 'HTTP');
    logger.debug('hidden');

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({
      service: 'remove-backend',
      level: 'info',
      context: 'HTTP',
      message: 'http_request',
      requestId: 'r1',
      statusCode: 200,
      authorization: '[REDACTED]',
    });
    expect(new Date(entry.timestamp).toString()).not.toBe('Invalid Date');
  });
});
