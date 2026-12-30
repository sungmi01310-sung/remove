import type { AppConfigService } from '../../config/app-config.service.js';
import { AiIntegrationService } from './ai-integration.service.js';
import { AiServerError } from './ai-integration.types.js';

const config = { aiServerUrl: 'http://ai-server:8000', aiServerTimeoutMs: 200 } as unknown as AppConfigService;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const livePayload = { status: 'ok', service: 'remove-ai-server', version: '0.1.0', timestamp: '2026-12-28T00:00:00Z' };

describe('AiIntegrationService', () => {
  it('환경변수 기반 URL로 /health/live를 호출하고 Request ID를 전달한다', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(livePayload));
    const service = new AiIntegrationService(config, fetchImpl);

    const result = await service.checkHealth('req-12345678');

    expect(result).toMatchObject({ ok: true, version: '0.1.0' });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://ai-server:8000/health/live');
    expect((init.headers as Record<string, string>)['x-request-id']).toBe('req-12345678');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('연결 실패 시 예외 없이 CONNECTION_FAILED를 반환한다', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const service = new AiIntegrationService(config, fetchImpl);

    await expect(service.checkHealth('req-12345678')).resolves.toMatchObject({ ok: false, reason: 'CONNECTION_FAILED' });
    expect(fetchImpl).toHaveBeenCalledTimes(1); // 재시도하지 않음
  });

  it('타임아웃 시 TIMEOUT을 반환한다', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const service = new AiIntegrationService(config, fetchImpl as unknown as typeof fetch);

    const started = Date.now();
    await expect(service.checkHealth('req-12345678', 50)).resolves.toMatchObject({ ok: false, reason: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('2xx가 아닌 응답은 UNEXPECTED_RESPONSE로 처리한다', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ detail: 'boom' }, 500));
    const service = new AiIntegrationService(config, fetchImpl);
    await expect(service.checkHealth('req-12345678')).resolves.toMatchObject({ ok: false, reason: 'UNEXPECTED_RESPONSE' });
  });

  it('예상과 다른 응답 형식은 정상으로 판단하지 않는다', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ status: 'ok', service: 'something-else', version: '1' }));
    const service = new AiIntegrationService(config, fetchImpl);
    await expect(service.checkHealth('req-12345678')).resolves.toMatchObject({ ok: false, reason: 'UNEXPECTED_RESPONSE' });
  });

  it('request()는 실패 시 AiServerError를 던진다(호출자가 처리)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('not json', { status: 200 }));
    const service = new AiIntegrationService(config, fetchImpl);
    await expect(service.request('/health/live', { requestId: 'req-12345678' })).rejects.toBeInstanceOf(AiServerError);
  });

  it('소수 Timeout(음성 길이 기반 계산값)도 정수로 올려 요청한다 — AbortSignal.timeout 정수 제약(STEP 14 CI 회귀)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(livePayload));
    const service = new AiIntegrationService(config, fetchImpl);
    await expect(service.request('/health/live', { requestId: 'req-12345678', timeoutMs: 69210.5 })).resolves.toMatchObject({ status: 200 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
