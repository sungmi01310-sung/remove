/**
 * STEP 14 실제 파이프라인 E2E: HTTP(NestJS 상담·녹음 API) → 사전 서명 URL로 RustFS 업로드(실제 S3 PUT) → 서버 검증
 * → TRANSCRIPTION 작업(AIJob+Outbox) → speech Queue(BullMQ) → Worker → FastAPI consultation-transcription
 * (RustFS 객체 SHA-256 검증 → PyAV 디코딩 → Silero VAD → 실제 faster-whisper 추론) → PostgreSQL Raw Transcript·세그먼트
 * → 수정 Revision → 확정 → STEP 15 입력 Contract. Queue·AI 서버·저장소·모델을 Mock으로 바꾸지 않는다.
 *
 * 음성은 GENERATED_TEST_AUDIO(Windows TTS 'Heami' 생성 한국어 — evaluation/stt/audio). 실제 사람·상담 음성이 아니다.
 * 모델은 CI에 설치한 whisper-tiny(시간 관리). 전사 정확도를 주장하지 않는다(CER은 기록만).
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client, createApp, fixtures, setTestEnv, waitFor, type TestApp } from './helpers.js';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} 환경변수가 필요합니다(docs/43·111 참고).`);
  return v;
};
const AUDIO_DIR = path.resolve(import.meta.dirname, '../../../ai-server/evaluation/stt/audio');
const MANIFEST = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../ai-server/evaluation/stt/dataset.manifest.json'), 'utf8')) as { samples: Array<{ sampleId: string; text: string }> };
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const silentWav = (seconds: number) => {
  const n = 16000 * seconds;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + n * 2, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(n * 2, 40);
  return Buffer.concat([h, Buffer.alloc(n * 2)]);
};

let t: TestApp;
let worker: INestApplicationContext | undefined;
let therapist: Client;
let patientId: string;
const timings: Array<Record<string, number | string | null>> = [];

async function login(email: string) {
  const c = new Client(t.app);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  return c;
}

async function uploadAndTranscribe(bytes: Buffer, mimeType: string, durationMs: number) {
  const cid = (await therapist.post(`/patients/${patientId}/consultations`, { title: 'E2E' })).body.data.id as string;
  const rid = (await therapist.post(`/consultations/${cid}/recordings`, { participantsConfirmed: true })).body.data.id as string;
  const intent = await therapist.post(`/consultation-recordings/${rid}/upload`, { mimeType, sizeBytes: bytes.byteLength, sha256: sha(bytes), durationMs });
  expect(intent.status).toBe(200);
  const put = await fetch(intent.body.data.uploadUrl, { method: 'PUT', headers: intent.body.data.requiredHeaders, body: new Uint8Array(bytes) });
  expect(put.ok).toBe(true);
  return { cid, rid };
}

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
  });
  t = await createApp();
  const f = fixtures(t.prisma);
  const org = await f.org();
  const th = await f.member(org.id, 'THERAPIST');
  const p = await f.member(org.id, 'PATIENT');
  await f.assign(org.id, th.therapistId!, p.patientId!);
  patientId = p.patientId!;
  therapist = await login(th.email);
  const patient = await login(p.email);
  for (const consentType of ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE']) {
    await patient.post('/patients/me/consents', { consentType, policyVersion: 'e2e-2026-12' });
  }
  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();
});

afterAll(async () => {
  if (timings.length) {
    const dir = path.resolve(import.meta.dirname, '../../test-results');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'stt-pipeline-timings.json'), JSON.stringify({ measuredAt: new Date().toISOString(), note: 'CI 실제 PostgreSQL·Redis(speech Queue)·FastAPI(faster-whisper)·RustFS. 작업 생성→완료 시각(DB) 기준. 생성 음성(TTS)', timings }, null, 2));
  }
  await worker?.close();
  await t?.close();
});

describe('STEP 14 상담 음성 전사 실제 파이프라인(실제 Whisper · 생성 음성)', () => {
  let transcriptId: string;

  it('녹음 업로드(RustFS) → 검증 → TRANSCRIPTION → speech Queue → Worker → FastAPI 실제 Whisper → Raw Transcript 저장', async () => {
    const sample = 'h01';
    const bytes = readFileSync(path.join(AUDIO_DIR, `${sample}.flac`));
    const { rid } = await uploadAndTranscribe(bytes, 'audio/flac', 3070);
    expect((await therapist.post(`/consultation-recordings/${rid}/finalize`)).status).toBe(200);
    const req = await therapist.post(`/consultation-recordings/${rid}/transcriptions`, {});
    expect(req.status).toBe(202);
    const rec = await waitFor(async () => (await therapist.get(`/consultation-recordings/${rid}`)).body.data, (r) => ['REVIEW_REQUIRED', 'FAILED', 'CANCELLED'].includes(r.status), 240_000, 500);
    // 실패하면 작업 오류 코드가 메시지에 나오도록 먼저 확인(진단용 — 기대값은 그대로)
    expect(rec.transcriptionErrorCode).toBeNull();
    expect(rec).toMatchObject({ status: 'REVIEW_REQUIRED', transcriptionStage: 'COMPLETED' });
    transcriptId = rec.transcriptId;
    const tr = (await therapist.get(`/transcriptions/${transcriptId}`)).body.data;
    expect(tr).toMatchObject({ reviewStatus: 'REVIEW_REQUIRED', draft: true, language: 'ko', modelId: process.env.PIPELINE_STT_MODEL_ID ?? 'whisper-tiny' });
    expect(tr.segments.length).toBeGreaterThan(0);
    expect(tr.segments.map((s: { aiText: string }) => s.aiText).join('')).toMatch(/[가-힣]/);
    const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: req.body.data.aiJobId } });
    const row = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job.id } });
    expect(row).toMatchObject({ analysisType: 'TRANSCRIPTION', engineKind: 'AI_MODEL', engineName: 'consultation-transcription' });
    const hyp = tr.segments.map((s: { aiText: string }) => s.aiText).join(' ');
    timings.push({
      sample,
      reference: MANIFEST.samples.find((s) => s.sampleId === sample)!.text,
      hypothesis: hyp,
      queueWaitMs: job.startedAt!.getTime() - job.createdAt.getTime(),
      endToEndMs: job.finishedAt!.getTime() - job.createdAt.getTime(),
      aiServerInferenceMs: row.inferenceDurationMs,
      workerTotalProcessingMs: row.totalProcessingDurationMs,
      audioDurationMs: tr.audioDurationMs,
      realTimeFactor: tr.realTimeFactor,
    });
  });

  it('수정 Revision → 확정 → STEP 15 입력 Contract(확정본만)', async () => {
    expect((await therapist.get(`/transcriptions/${transcriptId}/reviewed-input`)).status).toBe(409);
    const r = await therapist.post(`/transcriptions/${transcriptId}/revisions`, { baseRevision: 0, revisionType: 'TEXT_CORRECTION', changes: [{ segmentIndex: 0, text: '열 번이 아니라 다섯 번 했습니다.' }] });
    expect(r.status).toBe(201);
    expect((await therapist.post(`/transcriptions/${transcriptId}/finalize`, { baseRevision: 1, criticalTermsReviewed: true })).status).toBe(200);
    const input = (await therapist.get(`/transcriptions/${transcriptId}/reviewed-input`)).body.data;
    expect(input).toMatchObject({ reviewStatus: 'FINALIZED', transcriptRevision: 2 });
    expect(input.transcriptSegments[0].text).toBe('열 번이 아니라 다섯 번 했습니다.');
  });

  it('무음 녹음 → 실제 엔진이 NO_SPEECH(세그먼트 0, 텍스트를 만들지 않음)', async () => {
    const bytes = silentWav(4);
    const { rid } = await uploadAndTranscribe(bytes, 'audio/wav', 4000);
    await therapist.post(`/consultation-recordings/${rid}/finalize`);
    await therapist.post(`/consultation-recordings/${rid}/transcriptions`, {});
    const rec = await waitFor(async () => (await therapist.get(`/consultation-recordings/${rid}`)).body.data, (r) => ['REVIEW_REQUIRED', 'FAILED'].includes(r.status), 120_000, 500);
    expect(rec.status).toBe('REVIEW_REQUIRED');
    const tr = (await therapist.get(`/transcriptions/${rec.transcriptId}`)).body.data;
    expect(tr.qualityStatus).toBe('NO_SPEECH');
    expect(tr.segments).toEqual([]);
  });

  it('MIME 위장(내용이 음성 아님)은 업로드 검증에서 거부, 삭제 요청 후 원본 음성 객체 삭제', async () => {
    const fake = Buffer.from('not audio, just text '.repeat(40));
    const a = await uploadAndTranscribe(fake, 'audio/webm', 1000);
    expect((await therapist.post(`/consultation-recordings/${a.rid}/finalize`)).status).toBeGreaterThanOrEqual(400);
    const ok = await uploadAndTranscribe(silentWav(1), 'audio/wav', 1000);
    expect((await therapist.post(`/consultation-recordings/${ok.rid}/finalize`)).status).toBe(200);
    const key = (await t.prisma.consultationRecording.findUniqueOrThrow({ where: { id: ok.rid }, include: { file: true } })).file!.storageKey;
    expect((await therapist.del(`/consultation-recordings/${ok.rid}?includeTranscripts=true`)).status).toBe(200);
    const { StorageService } = await import('../../src/storage/storage.service.js');
    const storage = t.app.get(StorageService);
    await expect(storage.head(key)).rejects.toThrow();
  });
});
