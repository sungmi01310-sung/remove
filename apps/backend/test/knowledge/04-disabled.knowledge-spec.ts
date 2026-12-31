import { setTestEnv } from '../pose/helpers.js';
import { createKnowledgeApp, docs, world, type KnowledgeApp } from './helpers.js';

setTestEnv({ KNOWLEDGE_ENABLED: 'false' });

describe('지식 기능이 꺼진 경우', () => {
  let t: KnowledgeApp;
  beforeAll(async () => {
    t = await createKnowledgeApp();
  });
  afterAll(() => t.close());

  it('다른 기능에 영향을 주지 않고 접근 상태만 알려 준다', async () => {
    const w = await world(t);
    expect((await w.c.lead.get('/knowledge/access')).body.data).toEqual({ enabled: false, canManage: false, canPublish: false, canPublishGlobal: false, debugEnabled: false });
    expect((await w.c.lead.post('/knowledge/search', { query: '통증' })).body.error.code).toBe('FEATURE_DISABLED');
    expect((await docs(t).upload(w.c.lead, '본문')).code).toBe('FEATURE_DISABLED');
    expect((await w.c.lead.get('/auth/me')).status).toBe(200);
    expect(t.ai.calls).toHaveLength(0);
  });
});
