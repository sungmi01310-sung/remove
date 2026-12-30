/**
 * STEP 15 실제 파이프라인 E2E: STT(실제 whisper) → 치료사 Revision·확정 → HTTP 일지 생성 요청
 * → NOTE_GENERATION 작업(AIJob+Outbox) → llm-generation Queue(BullMQ, 실제 Redis) → Worker
 * → FastAPI TherapyNoteEngine(실제 HTTP·계약·검증·SOAP 조립) → PostgreSQL therapy_notes·evidence·revisions → 조회·편집·반려.
 *
 * LLM Provider는 AI 서버의 **Mock Provider(규칙 추출기)** 다. CI에는 GPU·LLM 모델이 없고 CPU 4B 추론은 수십 분이 걸리기 때문이다.
 * 결과는 isMock=true로 저장되며 확정할 수 없다. 이 테스트는 인프라 경로와 계약을 검증할 뿐, LLM 품질을 검증하지 않는다(문서 122·123).
 * 실제 LLM(Ollama qwen3 4B) 추론은 로컬 평가 스크립트(evaluate_therapy_note.py)로 측정했다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client, createApp, fixtures, setTestEnv, waitFor, type TestApp } from './helpers.js';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} 환경변수가 필요합니다(docs/43·111·122 참고).`);
  return v;
};
const AUDIO = readFileSync(path.resolve(import.meta.dirname, '../../../ai-server/evaluation/stt/audio/h01.flac'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const MODEL = process.env.PIPELINE_NOTE_MODEL_ID ?? 'mock-rule-extractor';

let t: TestApp;
let worker: INestApplicationContext | undefined;
let therapist: Client;
let patientId: string;

beforeAll(async () => {
  setTestEnv({
    REDIS_URL: need('PIPELINE_REDIS_URL'),
    AI_SERVER_URL: need('PIPELINE_AI_SERVER_URL'),
    AI_INTERNAL_SERVICE_TOKEN: need('PIPELINE_AI_TOKEN'),
    OBJECT_STORAGE_ENDPOINT: need('PIPELINE_STORAGE_ENDPOINT'),
    OBJECT_STORAGE_ACCESS_KEY: need('PIPELINE_STORAGE_ACCESS_KEY'),
    OBJECT_STORAGE_SECRET_KEY: need('PIPELINE_STORAGE_SECRET_KEY'),
    OBJECT_STORAGE_BUCKET: process.env.PIPELINE_STORAGE_BUCKET ?? 'remove-test',
    AI_QUEUE_NAME: `remove-test-${randomUUID().slice(0, 8)}`,
    AI_JOB_MAX_ATTEMPTS: '1',
    OUTBOX_POLL_INTERVAL_MS: '100',
    STT_MODEL_ID: process.env.PIPELINE_STT_MODEL_ID ?? 'whisper-tiny',
    NOTE_GENERATION_ENABLED: 'true',
    NOTE_LLM_MODEL_ID: MODEL,
  });
  t = await createApp();
  const f = fixtures(t.prisma);
  const org = await f.org();
  const th = await f.member(org.id, 'THERAPIST');
  const p = await f.member(org.id, 'PATIENT');
  await f.assign(org.id, th.therapistId!, p.patientId!);
  patientId = p.patientId!;
  therapist = new Client(t.app);
  expect((await therapist.login(th.email)).status).toBe(200);
  const patient = new Client(t.app);
  expect((await patient.login(p.email)).status).toBe(200);
  for (const consentType of ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE', 'AI_THERAPY_NOTE_GENERATION']) {
    await patient.post('/patients/me/consents', { consentType, policyVersion: 'e2e-2026-12' });
  }
  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();
});

afterAll(async () => {
  await worker?.close();
  await t?.close();
});

describe('STEP 15 치료 일지 초안 실제 파이프라인(실제 Redis·BullMQ·FastAPI · Mock LLM Provider)', () => {
  it('STT → Revision·확정 → 일지 생성 → llm-generation Queue → FastAPI → PENDING_REVIEW 초안(근거 연결) → 반려', async () => {
    const cid = (await therapist.post(`/patients/${patientId}/consultations`, { title: 'E2E' })).body.data.id as string;
    const rid = (await therapist.post(`/consultations/${cid}/recordings`, { participantsConfirmed: true })).body.data.id as string;
    const intent = await therapist.post(`/consultation-recordings/${rid}/upload`, { mimeType: 'audio/flac', sizeBytes: AUDIO.byteLength, sha256: sha(AUDIO), durationMs: 3070 });
    expect((await fetch(intent.body.data.uploadUrl, { method: 'PUT', headers: intent.body.data.requiredHeaders, body: new Uint8Array(AUDIO) })).ok).toBe(true);
    expect((await therapist.post(`/consultation-recordings/${rid}/finalize`)).status).toBe(200);
    expect((await therapist.post(`/consultation-recordings/${rid}/transcriptions`, {})).status).toBe(202);
    const rec = await waitFor(async () => (await therapist.get(`/consultation-recordings/${rid}`)).body.data, (r) => ['REVIEW_REQUIRED', 'FAILED'].includes(r.status), 240_000, 500);
    expect(rec.status).toBe('REVIEW_REQUIRED');
    const tid = rec.transcriptId as string;

    // 미확정 전사본은 입력으로 쓸 수 없다
    expect((await therapist.post(`/consultations/${cid}/therapy-notes/generate`, { transcriptId: tid })).status).toBe(409);
    // 치료사 검토: 첫 세그먼트를 상담 내용으로 수정(합성 문장 — 실제 환자 발화 아님) 후 화자 지정·확정
    await therapist.post(`/transcriptions/${tid}/revisions`, { baseRevision: 0, revisionType: 'TEXT_CORRECTION', changes: [{ segmentIndex: 0, text: '왼쪽 무릎이 계단 내려갈 때 아파요. 10점 만점에 6점 정도요.' }] });
    await therapist.post(`/transcriptions/${tid}/revisions`, { baseRevision: 1, revisionType: 'SPEAKER_LABEL_UPDATE', changes: [{ segmentIndex: 0, speakerLabel: 'PATIENT' }] });
    expect((await therapist.post(`/transcriptions/${tid}/finalize`, { baseRevision: 2, criticalTermsReviewed: true })).status).toBe(200);

    const g = await therapist.post(`/consultations/${cid}/therapy-notes/generate`, { transcriptId: tid });
    expect(g.status).toBe(202);
    const list = await waitFor(
      async () => (await therapist.get(`/consultations/${cid}/therapy-notes`)).body.data,
      (v) => v.notes.length > 0 || Boolean(v.lastFailedJob),
      180_000,
      500,
    );
    expect(list.lastFailedJob).toBeNull();
    const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: g.body.data.aiJobId } });
    expect(job).toMatchObject({ jobType: 'NOTE_GENERATION', status: 'SUCCEEDED' });
    const noteId = list.notes[0].id as string;
    const d = (await therapist.get(`/therapy-notes/${noteId}`)).body.data;
    expect(d).toMatchObject({ status: 'PENDING_REVIEW', isMock: true, transcriptRevision: 3 });
    expect(d.generation).toMatchObject({ providerType: 'MOCK', modelId: MODEL, modelDigest: null });
    expect(d.generation.tokenUsage.promptTokens).toBeNull();
    const pain = d.facts.find((f: { category: string }) => f.category === 'PAIN');
    expect(pain).toMatchObject({ laterality: 'LEFT', painScore: 6, negated: false });
    expect(pain.evidence[0].segmentIndex).toBe(0);
    expect(d.sections.subjective.status).toBe('DOCUMENTED');
    expect(d.sections.assessment.status).toBe('NOT_DOCUMENTED'); // 치료사 평가 발언 없음 → 만들지 않음
    expect(await t.prisma.therapyNoteEvidence.count({ where: { noteId } })).toBeGreaterThan(0);
    const ar = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job.id } });
    expect(ar).toMatchObject({ engineKind: 'LLM', analysisType: 'NOTE_GENERATION', engineName: 'therapy-note-generation' });
    expect(JSON.stringify(ar.details)).not.toContain('계단');

    // Mock은 확정 불가, 반려는 가능
    expect((await therapist.post(`/therapy-notes/${noteId}/approve`, { baseRevision: 0, evidenceReviewed: true })).status).toBe(409);
    expect((await therapist.post(`/therapy-notes/${noteId}/reject`, { baseRevision: 0, reason: 'E2E 반려' })).status).toBe(200);
  });
});
