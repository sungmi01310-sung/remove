import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { AnalysisExecuteRequest, AnalysisExecuteResponse, SpeechTranscriptionOutput, TherapyNoteGenerationOutput } from '@remove/shared-types';
import { StorageService } from '../../src/storage/storage.service.js';
import { okResponse, processorWith, publisherWith, recordingQueue, stubAi, workerConfig } from '../pipeline/helpers.js';
import { as, createApp, fixtures, grantAll, setTestEnv, type Client, type TestApp } from '../pose/helpers.js';

const MOCK_MODEL = 'mock-rule-extractor';
setTestEnv({ CONSULTATION_AUDIO_MAX_BYTES: String(5 * 1024 * 1024), STT_MODEL_ID: 'whisper-tiny', NOTE_GENERATION_ENABLED: 'true', NOTE_LLM_MODEL_ID: MOCK_MODEL });

class MemStorage {
  readonly objects = new Map<string, Buffer>();
  configured = true;
  bucket = 'remove-test';
  async presignPut(key: string) {
    return `memory://${key}`;
  }
  async head(key: string) {
    const b = this.objects.get(key);
    if (!b) {
      const { StorageObjectMissingError } = await import('../../src/storage/storage.service.js');
      throw new StorageObjectMissingError();
    }
    return { size: b.byteLength, contentType: undefined };
  }
  async getStream(key: string) {
    const b = this.objects.get(key)!;
    return { body: Readable.from([b]), size: b.byteLength };
  }
  async copy(src: string, dst: string) {
    this.objects.set(dst, Buffer.from(this.objects.get(src)!));
  }
  async putObject(key: string, body: Buffer) {
    this.objects.set(key, Buffer.from(body));
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

const root = path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/valid');
const STT = JSON.parse(readFileSync(path.join(root, 'speech-transcription-output.json'), 'utf8')).payload as SpeechTranscriptionOutput;
const NOTE = JSON.parse(readFileSync(path.join(root, 'therapy-note-generation-output.json'), 'utf8')).payload as TherapyNoteGenerationOutput;
const AUDIO = readFileSync(path.resolve(import.meta.dirname, '../../../ai-server/evaluation/stt/audio/h01.flac'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const NOTE_CONSENTS = ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE', 'AI_THERAPY_NOTE_GENERATION'];
const WCFG = workerConfig({ consultationAudioMaxSeconds: 900, aiSttTimeoutMs: 900_000, noteGenerationEnabled: true, aiLlmTimeoutMs: 60_000 });

/**
 * STEP 15 AI 치료 일지 초안 — 확정 전사본만 입력, 동의 2종, Worker 저장(스텁 AI: Mock Provider 계약 Fixture),
 * 응답 검증(해시·모델·근거 세그먼트), 경합 가드(전사본 재검토), 편집 Revision·충돌, Mock 확정 금지, 반려 불변.
 * 실제 LLM 품질은 AI 서버 평가(evaluation/therapy_note)에서 측정한다 — 이 테스트는 Backend 정합성만 본다.
 */
describe('AI 치료 일지 초안(STEP 15)', () => {
  let t: TestApp & { storage: MemStorage };
  let W: { f: ReturnType<typeof fixtures>; o: { id: string }; t1: { therapistId: string | null; email: string }; t2: { email: string }; admin: { email: string } };
  let t1: Client;
  let t2: Client;
  let admin: Client;

  beforeAll(async () => {
    const storage = new MemStorage();
    const app = await createApp((b) => b.overrideProvider(StorageService).useValue(storage));
    t = Object.assign(app, { storage });
    const f = fixtures(t.prisma);
    const o = await f.org();
    W = { f, o, t1: await f.member(o.id, 'THERAPIST'), t2: await f.member(o.id, 'THERAPIST'), admin: await f.member(o.id, 'ADMIN') };
    t1 = await as(t, W.t1.email);
    t2 = await as(t, W.t2.email);
    admin = await as(t, W.admin.email);
  });
  afterAll(() => t.close());

  async function patient(consents: string[] = NOTE_CONSENTS) {
    const m = await W.f.member(W.o.id, 'PATIENT');
    await W.f.assign(W.o.id, W.t1.therapistId!, m.patientId!);
    const c = await as(t, m.email);
    if (consents.length) await grantAll(c, consents);
    return { m, c };
  }

  async function runJob(jobId: string, respond: (req: AnalysisExecuteRequest) => Promise<AnalysisExecuteResponse> | AnalysisExecuteResponse) {
    const q = recordingQueue();
    const speech = recordingQueue();
    const llm = recordingQueue();
    await publisherWith(t.prisma).publishBatch(q.queue, speech.queue, llm.queue);
    let seen: AnalysisExecuteRequest | undefined;
    const outcome = await processorWith(t.prisma, stubAi(async (req) => ((seen = req), respond(req))), WCFG, t.storage)
      .process({ aiJobId: jobId, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' })
      .catch((e: Error) => `error:${e.message}`);
    return { outcome, seen, llmQueued: llm.added.length, defaultQueued: q.added.length };
  }

  /** 녹음 → 전사(스텁) → 확정까지 */
  async function finalized(consents?: string[]) {
    const { m, c } = await patient(consents);
    const cid = (await t1.post(`/patients/${m.patientId}/consultations`, { title: '데모 상담' })).body.data.id as string;
    const rid = (await t1.post(`/consultations/${cid}/recordings`, { participantsConfirmed: true })).body.data.id as string;
    const intent = await t1.post(`/consultation-recordings/${rid}/upload`, { mimeType: 'audio/flac', sizeBytes: AUDIO.byteLength, sha256: sha(AUDIO), durationMs: 3070 });
    t.storage.objects.set((intent.body.data.uploadUrl as string).replace('memory://', ''), Buffer.from(AUDIO));
    expect((await t1.post(`/consultation-recordings/${rid}/finalize`)).status).toBe(200);
    const job = (await t1.post(`/consultation-recordings/${rid}/transcriptions`, {})).body.data.aiJobId as string;
    const r = await runJob(job, (req) => {
      const inp = req.transcriptionInput!;
      return okResponse(req, {
        source: 'PATIENT_DATA',
        engine: { name: 'consultation-transcription', version: '1.0.0', kind: 'AI_MODEL', modelName: inp.modelId, modelVersion: inp.modelRevision, device: 'cpu' },
        metrics: [],
        qualityFlags: STT.qualityFlags,
        transcription: { ...STT, consultationId: inp.consultationId, recordingId: inp.recordingId, audioArtifactHash: req.inputFile!.sha256, model: { ...STT.model, modelId: inp.modelId, modelRevision: inp.modelRevision } },
      });
    });
    expect(r.outcome).toBe('succeeded');
    const tid = (await t1.get(`/consultation-recordings/${rid}`)).body.data.transcriptId as string;
    return { m, c, cid, rid, tid };
  }

  async function finalize(tid: string) {
    const tr = (await t1.get(`/transcriptions/${tid}`)).body.data;
    const fin = await t1.post(`/transcriptions/${tid}/finalize`, { baseRevision: tr.currentRevision, criticalTermsReviewed: true });
    expect(fin.status).toBe(200);
  }

  /** AI 서버 응답 스텁: Mock Provider 계약 Fixture를 이번 입력에 맞춘다(근거 세그먼트 번호를 실제 입력 범위로) */
  function noteResponse(req: AnalysisExecuteRequest, over: Partial<TherapyNoteGenerationOutput> = {}): AnalysisExecuteResponse {
    const inp = req.noteGenerationInput!;
    const idx = inp.segments.map((s) => s.segmentIndex);
    const fit = (i: number) => idx[Math.min(i, idx.length - 1)]!;
    const ev = <T extends { segmentIndex: number }>(list: T[]) => list.map((e) => ({ ...e, segmentIndex: fit(e.segmentIndex) }));
    const note: TherapyNoteGenerationOutput = {
      ...NOTE,
      consultationId: inp.consultationId,
      transcriptId: inp.transcriptId,
      transcriptRevision: inp.transcriptRevision,
      inputHash: inp.inputHash,
      provider: { ...NOTE.provider, modelId: inp.modelId },
      facts: NOTE.facts.map((f) => ({ ...f, evidence: ev(f.evidence) })),
      soap: Object.fromEntries((Object.entries(NOTE.soap) as [string, TherapyNoteGenerationOutput['soap']['subjective']][]).map(([k, s]) => [k, { ...s, items: s.items.map((i) => ({ ...i, evidence: ev(i.evidence) })) }])) as unknown as TherapyNoteGenerationOutput['soap'],
      inputFlags: NOTE.inputFlags.map((f) => ({ ...f, segmentIndex: fit(f.segmentIndex) })),
      ...over,
    };
    return okResponse(req, {
      source: 'PATIENT_DATA',
      engine: { name: 'therapy-note-generation', version: '1.0.0', kind: 'LLM', modelName: inp.modelId, modelVersion: null, device: 'cpu' },
      metrics: [],
      qualityFlags: [],
      therapyNote: note,
    });
  }

  async function generated() {
    const w = await finalized();
    await finalize(w.tid);
    const g = await t1.post(`/consultations/${w.cid}/therapy-notes/generate`, { transcriptId: w.tid });
    expect(g.status).toBe(202);
    const r = await runJob(g.body.data.aiJobId, (req) => noteResponse(req));
    expect(r.outcome).toBe('succeeded');
    const list = (await t1.get(`/consultations/${w.cid}/therapy-notes`)).body.data;
    return { ...w, jobId: g.body.data.aiJobId as string, noteId: list.notes[0].id as string, run: r };
  }

  it('01 미확정 전사본으로는 생성할 수 없다(409), 동의(AI_THERAPY_NOTE_GENERATION) 없으면 403', async () => {
    const a = await finalized();
    const r = await t1.post(`/consultations/${a.cid}/therapy-notes/generate`, { transcriptId: a.tid });
    expect(r.status).toBe(409);
    expect(r.body.error.details[0].reason).toBe('TRANSCRIPT_NOT_FINALIZED');
    const b = await finalized(NOTE_CONSENTS.filter((c) => c !== 'AI_THERAPY_NOTE_GENERATION'));
    await finalize(b.tid);
    expect((await t1.post(`/consultations/${b.cid}/therapy-notes/generate`, { transcriptId: b.tid })).status).toBe(403);
    expect(await t.prisma.aIJob.count({ where: { consultationId: { in: [a.cid, b.cid] }, jobType: 'NOTE_GENERATION' } })).toBe(0);
  });

  it('02 비담당 치료사·ADMIN은 접근 불가, 다른 상담의 전사본 ID 변조는 404', async () => {
    const w = await generated();
    expect((await t2.get(`/therapy-notes/${w.noteId}`)).status).toBe(404);
    expect((await t2.post(`/consultations/${w.cid}/therapy-notes/generate`, { transcriptId: w.tid })).status).toBe(404);
    expect((await admin.get(`/therapy-notes/${w.noteId}`)).status).toBe(403);
    const other = await finalized();
    await finalize(other.tid);
    expect((await t1.post(`/consultations/${other.cid}/therapy-notes/generate`, { transcriptId: w.tid })).status).toBe(404);
  });

  it('03 생성 → llm-generation Queue → 확정 전사본 입력 → PENDING_REVIEW 초안·근거·Revision 0 저장(자동 확정 없음)', async () => {
    const w = await generated();
    expect(w.run.llmQueued).toBeGreaterThanOrEqual(1);
    const inp = w.run.seen!.noteGenerationInput!;
    expect(inp).toMatchObject({ reviewStatus: 'FINALIZED', transcriptId: w.tid, modelId: MOCK_MODEL, promptVersion: 'tn-extract-v1' });
    expect(inp.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(inp)).not.toMatch(/@|010-/); // 이름·연락처 없음(세그먼트 번호·화자·문장·시간만)
    const d = (await t1.get(`/therapy-notes/${w.noteId}`)).body.data;
    expect(d).toMatchObject({ status: 'PENDING_REVIEW', isMock: true, currentRevision: 0, transcriptId: w.tid });
    expect(d.sections.assessment.status).toBe(NOTE.soap.assessment.status);
    expect(d.generation).toMatchObject({ providerType: 'MOCK', modelDigest: null });
    expect(d.generation.tokenUsage.promptTokens).toBeNull(); // Mock에 가짜 Token 수 없음
    expect(await t.prisma.therapyNoteEvidence.count({ where: { noteId: w.noteId } })).toBeGreaterThan(0);
    const revs = (await t1.get(`/therapy-notes/${w.noteId}/revisions`)).body.data;
    expect(revs).toHaveLength(1);
    expect(revs[0]).toMatchObject({ version: 0, revisionType: 'AI_GENERATED', editedByName: null });
    const ar = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: w.jobId } });
    expect(ar).toMatchObject({ engineKind: 'LLM', analysisType: 'NOTE_GENERATION', modelName: MOCK_MODEL, modelVersion: null });
    expect(JSON.stringify(ar.details)).not.toContain(NOTE.facts[0]!.statement); // 결과 메타데이터에 본문 없음
    // 같은 입력 재요청은 기존 노트 반환
    const again = await t1.post(`/consultations/${w.cid}/therapy-notes/generate`, { transcriptId: w.tid });
    expect(again.body.data).toMatchObject({ replayed: true, noteId: w.noteId });
  });

  it('04 응답 검증: 입력 해시·모델이 다르거나 없는 세그먼트를 근거로 들면 저장하지 않는다', async () => {
    const w = await finalized();
    await finalize(w.tid);
    for (const over of [
      (req: AnalysisExecuteRequest) => noteResponse(req, { inputHash: 'f'.repeat(64) }),
      (req: AnalysisExecuteRequest) => noteResponse(req, { provider: { ...NOTE.provider, modelId: 'other-model' } }),
      (req: AnalysisExecuteRequest) => {
        const r = noteResponse(req);
        r.therapyNote!.facts[0]!.evidence[0]!.segmentIndex = 9999;
        return r;
      },
    ]) {
      const g = await t1.post(`/consultations/${w.cid}/therapy-notes/generate`, { transcriptId: w.tid, regenerate: true });
      expect(g.status).toBe(202);
      const r = await runJob(g.body.data.aiJobId, over);
      expect(String(r.outcome)).toMatch(/error|failed|retry/);
      expect(await t.prisma.therapyNote.count({ where: { aiJobId: g.body.data.aiJobId } })).toBe(0);
      await t.prisma.aIJob.updateMany({ where: { id: g.body.data.aiJobId, status: { notIn: ['FAILED', 'CANCELLED', 'SUCCEEDED'] } }, data: { status: 'FAILED', finishedAt: new Date(), leaseExpiresAt: null } });
    }
  });

  it('05 생성 중 전사본이 바뀌면(Revision 불일치) 결과를 저장하지 않는다', async () => {
    const w = await finalized();
    await finalize(w.tid);
    const g = await t1.post(`/consultations/${w.cid}/therapy-notes/generate`, { transcriptId: w.tid });
    const r = await runJob(g.body.data.aiJobId, async (req) => {
      await t.prisma.transcript.update({ where: { id: w.tid }, data: { reviewStatus: 'SUPERSEDED' } });
      return noteResponse(req);
    });
    expect(String(r.outcome)).toMatch(/INPUT_MISMATCH|failed|error/i);
    expect(await t.prisma.therapyNote.count({ where: { aiJobId: g.body.data.aiJobId } })).toBe(0);
  });

  it('06 생성 중 동의 철회 → 저장 안 함', async () => {
    const w = await finalized();
    await finalize(w.tid);
    const g = await t1.post(`/consultations/${w.cid}/therapy-notes/generate`, { transcriptId: w.tid });
    const r = await runJob(g.body.data.aiJobId, async (req) => {
      await w.c.post('/patients/me/consents/AI_THERAPY_NOTE_GENERATION/revoke');
      return noteResponse(req);
    });
    expect(String(r.outcome)).toMatch(/CONSENT_REVOKED|cancel/i);
    expect(await t.prisma.therapyNote.count({ where: { aiJobId: g.body.data.aiJobId } })).toBe(0);
  });

  it('07 편집: Revision 추가·동시 수정 409·근거 없는 사실 연결 거부(422)', async () => {
    const w = await generated();
    const d = (await t1.get(`/therapy-notes/${w.noteId}`)).body.data;
    const sections = structuredClone(d.sections);
    sections.plan = { status: 'DOCUMENTED', items: [...sections.plan.items, { text: '다음 방문 때 계단 동작 다시 확인', factIds: [], origin: 'THERAPIST', needsReview: false }] };
    const e1 = await t1.patch(`/therapy-notes/${w.noteId}`, { baseRevision: 0, sections, reason: '치료사 추가' });
    expect(e1.status).toBe(200);
    expect(e1.body.data.currentRevision).toBe(1);
    expect((await t1.patch(`/therapy-notes/${w.noteId}`, { baseRevision: 0, sections })).status).toBe(409);
    const bad = structuredClone(sections);
    bad.plan.items[bad.plan.items.length - 1].factIds = ['F999'];
    const r = await t1.patch(`/therapy-notes/${w.noteId}`, { baseRevision: 1, sections: bad });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('NOTE_INVALID_SECTIONS');
    const revs = (await t1.get(`/therapy-notes/${w.noteId}/revisions`)).body.data;
    expect(revs.map((x: { revisionType: string }) => x.revisionType)).toEqual(['AI_GENERATED', 'THERAPIST_EDIT']);
  });

  it('08 Mock 결과는 확정 불가(API 409 + DB CHECK), 근거 검토 확인 없으면 400', async () => {
    const w = await generated();
    expect((await t1.post(`/therapy-notes/${w.noteId}/approve`, { baseRevision: 0 })).status).toBe(400);
    const r = await t1.post(`/therapy-notes/${w.noteId}/approve`, { baseRevision: 0, evidenceReviewed: true });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NOTE_MOCK_NOT_APPROVABLE');
    await expect(t.prisma.therapyNote.update({ where: { id: w.noteId }, data: { status: 'APPROVED', approvedAt: new Date(), approvedByUserId: w.m.user.id } })).rejects.toThrow();
  });

  it('09 확정(비 Mock): 검토 기록·이전 확정본 SUPERSEDED·확정 후 변경 불가(API·DB)', async () => {
    const w = await generated();
    // 비 Mock 노트 시나리오: 같은 상담에 실제 Provider 메타데이터를 가진 노트를 DB에 직접 만든다(테스트 전용, LLM 품질과 무관)
    const src = await t.prisma.therapyNote.findUniqueOrThrow({ where: { id: w.noteId } });
    const real = await t.prisma.therapyNote.create({
      data: {
        organizationId: src.organizationId, consultationId: src.consultationId, patientId: src.patientId, therapistId: src.therapistId, transcriptId: src.transcriptId,
        version: src.version + 1, parentNoteId: src.id, subjective: src.subjective ?? undefined, objective: src.objective ?? undefined, assessment: src.assessment ?? undefined, plan: src.plan ?? undefined,
        status: 'PENDING_REVIEW', promptVersion: src.promptVersion, facts: src.facts ?? undefined, isMock: false, transcriptRevision: src.transcriptRevision, inputHash: src.inputHash,
      },
    });
    const ok = await t1.post(`/therapy-notes/${real.id}/approve`, { baseRevision: 0, evidenceReviewed: true, comment: '근거 확인함' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'APPROVED', currentRevision: 1 });
    expect(await t.prisma.therapyNoteReview.count({ where: { noteId: real.id, decision: 'APPROVED', evidenceReviewed: true } })).toBe(1);
    const d = (await t1.get(`/therapy-notes/${real.id}`)).body.data;
    expect((await t1.patch(`/therapy-notes/${real.id}`, { baseRevision: 1, sections: d.sections })).status).toBe(409);
    await expect(t.prisma.therapyNote.update({ where: { id: real.id }, data: { plan: { status: 'NOT_DOCUMENTED', items: [] } } })).rejects.toThrow();
    await expect(t.prisma.therapyNoteRevision.updateMany({ where: { noteId: real.id }, data: { reason: '조작' } })).rejects.toThrow();
    await expect(t.prisma.therapyNote.delete({ where: { id: w.noteId } })).rejects.toThrow(); // AI 노트 삭제 불가
  });

  it('10 반려: 사유 필수, 반려 후 변경 불가', async () => {
    const w = await generated();
    expect((await t1.post(`/therapy-notes/${w.noteId}/reject`, { baseRevision: 0 })).status).toBe(400);
    const r = await t1.post(`/therapy-notes/${w.noteId}/reject`, { baseRevision: 0, reason: '근거와 다른 문장 포함' });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('REJECTED');
    expect((await t1.post(`/therapy-notes/${w.noteId}/reject`, { baseRevision: 1, reason: 'x' })).status).toBe(409);
    await expect(t.prisma.therapyNote.update({ where: { id: w.noteId }, data: { status: 'PENDING_REVIEW', rejectedAt: null, rejectedByMembershipId: null } })).rejects.toThrow();
  });

  it('11 감사 로그·작업 행에 일지 본문·전사 원문이 남지 않는다', async () => {
    const w = await generated();
    const logs = await t.prisma.auditLog.findMany({ where: { resourceId: { in: [w.noteId, w.cid] } } });
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['THERAPY_NOTE_GENERATION_REQUESTED']));
    const blob = JSON.stringify(logs) + JSON.stringify(await t.prisma.aIJob.findUniqueOrThrow({ where: { id: w.jobId } }));
    for (const f of NOTE.facts) expect(blob).not.toContain(f.statement);
    for (const s of STT.segments) expect(blob).not.toContain(s.text);
  });
});
