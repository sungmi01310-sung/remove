import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { AnalysisExecuteRequest, AnalysisExecuteResponse, SpeechTranscriptionOutput } from '@remove/shared-types';
import { StorageService } from '../../src/storage/storage.service.js';
import { okResponse, processorWith, publisherWith, recordingQueue, stubAi, workerConfig } from '../pipeline/helpers.js';
import { as, createApp, fixtures, grantAll, setTestEnv, type Client, type TestApp } from '../pose/helpers.js';

setTestEnv({ CONSULTATION_AUDIO_MAX_BYTES: String(5 * 1024 * 1024), STT_MODEL_ID: 'whisper-tiny' });

/** S3 호환 저장소 테스트 더블(사전 서명 PUT을 흉내: URL에서 staging 키를 꺼내 테스트가 직접 쓴다) */
class ConsultStorage {
  readonly objects = new Map<string, Buffer>();
  readonly deleted: string[] = [];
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
    const b = this.objects.get(key);
    if (!b) throw new Error('missing');
    return { body: Readable.from([b]), size: b.byteLength };
  }
  async copy(src: string, dst: string) {
    this.objects.set(dst, Buffer.from(this.objects.get(src)!));
  }
  async putObject(key: string, body: Buffer) {
    this.objects.set(key, Buffer.from(body));
  }
  async delete(key: string) {
    this.deleted.push(key);
    this.objects.delete(key);
  }
}

const FIXTURE = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/valid/speech-transcription-output.json'), 'utf8'),
).payload as SpeechTranscriptionOutput;
const AUDIO = readFileSync(path.resolve(import.meta.dirname, '../../../ai-server/evaluation/stt/audio/h01.flac'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const AUDIO_CONSENTS = ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE'];
const WCFG = workerConfig({ consultationAudioMaxSeconds: 900, aiSttTimeoutMs: 900_000 });

/**
 * STEP 14 상담 녹음·전사 — 권한·동의·업로드 검증·작업 생성·Worker 저장(스텁 AI)·불변 원문·Revision·확정·STEP 15 Contract·삭제.
 */
describe('상담 녹음·전사(STEP 14)', () => {
  let t: TestApp & { storage: ConsultStorage };
  let W: Awaited<ReturnType<typeof world>>;

  async function world() {
    const f = fixtures(t.prisma);
    const o = await f.org();
    const admin = await f.member(o.id, 'ADMIN');
    const t1 = await f.member(o.id, 'THERAPIST');
    const t2 = await f.member(o.id, 'THERAPIST');
    const p1 = await f.member(o.id, 'PATIENT');
    await f.assign(o.id, t1.therapistId!, p1.patientId!);
    const ob = await f.org();
    const tb = await f.member(ob.id, 'THERAPIST');
    return { f, o, admin, t1, t2, p1, ob, tb };
  }

  let t1: Client;
  let t2: Client;
  let admin: Client;
  let p1: Client;
  let tb: Client;

  beforeAll(async () => {
    const storage = new ConsultStorage();
    const app = await createApp((b) => b.overrideProvider(StorageService).useValue(storage));
    t = Object.assign(app, { storage });
    W = await world();
    t1 = await as(t, W.t1.email);
    t2 = await as(t, W.t2.email);
    admin = await as(t, W.admin.email);
    p1 = await as(t, W.p1.email);
    tb = await as(t, W.tb.email);
  });
  afterAll(() => t.close());

  /** 새 환자(동의 지정) + T1 담당 */
  async function patient(consents: string[] = AUDIO_CONSENTS) {
    const m = await W.f.member(W.o.id, 'PATIENT');
    await W.f.assign(W.o.id, W.t1.therapistId!, m.patientId!);
    const c = await as(t, m.email);
    if (consents.length) await grantAll(c, consents);
    return { m, c };
  }

  async function consultation(patientId: string) {
    const r = await t1.post(`/patients/${patientId}/consultations`, { title: '데모 상담' });
    expect(r.status).toBe(201);
    return r.body.data.id as string;
  }

  async function uploaded(patientId: string, bytes: Buffer = AUDIO, mimeType = 'audio/flac') {
    const cid = await consultation(patientId);
    const rec = await t1.post(`/consultations/${cid}/recordings`, { participantsConfirmed: true });
    expect(rec.status).toBe(201);
    const rid = rec.body.data.id as string;
    const intent = await t1.post(`/consultation-recordings/${rid}/upload`, { mimeType, sizeBytes: bytes.byteLength, sha256: sha(bytes), durationMs: 3070 });
    expect(intent.status).toBe(200);
    const key = (intent.body.data.uploadUrl as string).replace('memory://', '');
    expect(key).not.toMatch(/데모|patient|@/); // 서버 생성 키(이름·상담 내용 없음)
    t.storage.objects.set(key, Buffer.from(bytes));
    return { cid, rid, key };
  }

  function sttResponse(req: AnalysisExecuteRequest, over: Partial<SpeechTranscriptionOutput> = {}): AnalysisExecuteResponse {
    const inp = req.transcriptionInput!;
    return okResponse(req, {
      source: 'PATIENT_DATA',
      engine: { name: 'consultation-transcription', version: '1.0.0', kind: 'AI_MODEL', modelName: inp.modelId, modelVersion: inp.modelRevision, device: 'cpu' },
      metrics: [],
      qualityFlags: FIXTURE.qualityFlags,
      transcription: {
        ...FIXTURE,
        consultationId: inp.consultationId,
        recordingId: inp.recordingId,
        audioArtifactHash: req.inputFile!.sha256,
        model: { ...FIXTURE.model, modelId: inp.modelId, modelRevision: inp.modelRevision },
        ...over,
      },
    });
  }

  async function runJob(jobId: string, respond: (req: AnalysisExecuteRequest) => Promise<AnalysisExecuteResponse> | AnalysisExecuteResponse) {
    const q = recordingQueue();
    const speech = recordingQueue();
    await publisherWith(t.prisma).publishBatch(q.queue, speech.queue);
    let seen: AnalysisExecuteRequest | undefined;
    const outcome = await processorWith(t.prisma, stubAi(async (req) => ((seen = req), respond(req))), WCFG, t.storage)
      .process({ aiJobId: jobId, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' })
      .catch((e: Error) => `error:${e.message}`);
    return { outcome, seen, speechQueued: speech.added.length, defaultQueued: q.added.length };
  }

  async function transcribed() {
    const { m, c } = await patient();
    const { rid } = await uploaded(m.patientId!);
    expect((await t1.post(`/consultation-recordings/${rid}/finalize`)).status).toBe(200);
    const job = await t1.post(`/consultation-recordings/${rid}/transcriptions`, {});
    expect(job.status).toBe(202);
    const r = await runJob(job.body.data.aiJobId, (req) => sttResponse(req));
    expect(r.outcome).toBe('succeeded');
    const rec = await t1.get(`/consultation-recordings/${rid}`);
    return { m, c, rid, tid: rec.body.data.transcriptId as string, jobId: job.body.data.aiJobId as string, run: r };
  }

  // ── 권한·동의 ────────────────────────────────────────────────────────────

  it('01 동의 없음·참여자 확인 없음이면 녹음 세션을 만들 수 없다', async () => {
    const { m } = await patient(['AUDIO_RECORDING']);
    const cid = await consultation(m.patientId!);
    expect((await t1.post(`/consultations/${cid}/recordings`, { participantsConfirmed: true })).status).toBe(403);
    const ok = await patient();
    const cid2 = await consultation(ok.m.patientId!);
    expect((await t1.post(`/consultations/${cid2}/recordings`, { participantsConfirmed: false })).status).toBe(400);
    expect((await t1.post(`/consultations/${cid2}/recordings`, {})).status).toBe(400);
  });

  it('02 ADMIN·비담당 치료사·다른 기관·환자는 상담·녹음·전사에 접근할 수 없다', async () => {
    const { tid, rid, m } = await transcribed();
    for (const c of [t2, tb]) {
      expect((await c.get(`/consultation-recordings/${rid}`)).status).toBe(404);
      expect((await c.get(`/transcriptions/${tid}`)).status).toBe(404);
      expect((await c.get(`/consultation-recordings/${rid}/audio`)).status).toBe(404);
    }
    for (const c of [admin, p1]) {
      expect((await c.get(`/transcriptions/${tid}`)).status).toBe(403);
      expect((await c.get(`/consultation-recordings/${rid}/audio`)).status).toBe(403);
      expect((await c.get(`/patients/${m.patientId}/consultations`)).status).toBe(403);
    }
    // ID 변조: 존재하지 않는 전사·녹음
    expect((await t1.get(`/transcriptions/${randomUUID()}`)).status).toBe(404);
    expect((await t1.get(`/consultation-recordings/${randomUUID()}/audio`)).status).toBe(404);
  });

  // ── 업로드 검증 ──────────────────────────────────────────────────────────

  it('03 업로드: 체크섬 불일치·MIME 위장(내용이 음성 아님)·크기 초과는 거부, 음성 파일은 범용 /files로 내려받지 못한다', async () => {
    const { m } = await patient();
    const a = await uploaded(m.patientId!);
    t.storage.objects.set(a.key, Buffer.concat([AUDIO.subarray(0, AUDIO.byteLength - 1), Buffer.from([0])]));
    const bad = await t1.post(`/consultation-recordings/${a.rid}/finalize`);
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect((await t1.get(`/consultation-recordings/${a.rid}`)).body.data.status).toBe('FAILED');
    const fake = Buffer.from('이 파일은 음성이 아닌 텍스트입니다 '.repeat(20));
    const b = await uploaded(m.patientId!, fake, 'audio/wav');
    expect((await t1.post(`/consultation-recordings/${b.rid}/finalize`)).status).toBeGreaterThanOrEqual(400);
    const cid = await consultation(m.patientId!);
    const rec = await t1.post(`/consultations/${cid}/recordings`, { participantsConfirmed: true });
    const big = await t1.post(`/consultation-recordings/${rec.body.data.id}/upload`, { mimeType: 'audio/webm', sizeBytes: 6 * 1024 * 1024, sha256: 'a'.repeat(64) });
    expect(big.status).toBe(422); // 기존 파일 API 규칙(FILE_TOO_LARGE)
    expect(big.body.error.code).toBe('FILE_TOO_LARGE');
    const c = await uploaded(m.patientId!);
    expect((await t1.post(`/consultation-recordings/${c.rid}/finalize`)).status).toBe(200);
    const fileId = (await t1.get(`/consultation-recordings/${c.rid}`)).body.data.fileId as string;
    expect((await t1.get(`/files/${fileId}/download`)).status).toBe(404);
    expect((await t1.get(`/files/${fileId}`)).status).toBe(404);
  });

  // ── 전사 작업·Worker 저장 ─────────────────────────────────────────────────

  it('04 전사 요청 → speech Queue로 발행 → Worker가 Raw Transcript·세그먼트 저장(검토 필요), 같은 설정 재요청은 같은 작업', async () => {
    const { m } = await patient();
    const { rid } = await uploaded(m.patientId!);
    await t1.post(`/consultation-recordings/${rid}/finalize`);
    const a = await t1.post(`/consultation-recordings/${rid}/transcriptions`, {});
    const again = await t1.post(`/consultation-recordings/${rid}/transcriptions`, {});
    expect(again.body.data.aiJobId).toBe(a.body.data.aiJobId);
    expect(again.body.data.replayed).toBe(true);
    const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: a.body.data.aiJobId } });
    expect(job).toMatchObject({ jobType: 'TRANSCRIPTION', patientId: m.patientId });
    expect((job.inputPayload as { modelRevision: string }).modelRevision).toHaveLength(40);
    const r = await runJob(job.id, (req) => sttResponse(req));
    expect(r.outcome).toBe('succeeded');
    expect(r.speechQueued).toBeGreaterThanOrEqual(1); // TRANSCRIPTION은 전용 Queue
    expect(r.seen!.transcriptionInput).toMatchObject({ recordingId: rid, modelId: 'whisper-tiny', language: 'ko', vadFilter: true });
    expect(r.seen!.inputFile!.sha256).toBe(sha(AUDIO));
    const rec = (await t1.get(`/consultation-recordings/${rid}`)).body.data;
    expect(rec.status).toBe('REVIEW_REQUIRED');
    expect(rec.transcriptionStage).toBe('COMPLETED');
    const tr = (await t1.get(`/transcriptions/${rec.transcriptId}`)).body.data;
    expect(tr.reviewStatus).toBe('REVIEW_REQUIRED');
    expect(tr.draft).toBe(true);
    expect(tr.segments.map((s: { aiText: string }) => s.aiText).join(' ')).toBe(FIXTURE.segments.map((s) => s.text).join(' '));
    expect(tr.segments.every((s: { speakerLabel: string }) => s.speakerLabel === 'UNKNOWN')).toBe(true); // 자동 화자 가정 없음
    // AI 결과 행에는 전사 텍스트를 두지 않는다(메타데이터만)
    const ar = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job.id } });
    expect(JSON.stringify(ar.details)).not.toContain(FIXTURE.segments[0]!.text);
  });

  it('05 Raw 세그먼트는 DB에서도 수정할 수 없다(트리거)', async () => {
    const { tid } = await transcribed();
    await expect(t.prisma.transcriptSegment.updateMany({ where: { transcriptId: tid }, data: { text: '조작' } })).rejects.toThrow();
  });

  it('06 응답 검증: 다른 녹음·다른 음성 해시·다른 모델의 결과는 저장하지 않는다', async () => {
    const { m } = await patient();
    const { rid } = await uploaded(m.patientId!);
    await t1.post(`/consultation-recordings/${rid}/finalize`);
    const job = (await t1.post(`/consultation-recordings/${rid}/transcriptions`, {})).body.data.aiJobId as string;
    const r = await runJob(job, (req) => sttResponse(req, { audioArtifactHash: 'f'.repeat(64) }));
    expect(String(r.outcome)).toMatch(/error|failed|retry/);
    expect(await t.prisma.transcript.count({ where: { aiJobId: job } })).toBe(0);
  });

  it('07 STT 실행 중 동의 철회 → 결과 저장 안 함(CONSENT_REVOKED)', async () => {
    const { m, c } = await patient();
    const { rid } = await uploaded(m.patientId!);
    await t1.post(`/consultation-recordings/${rid}/finalize`);
    const job = (await t1.post(`/consultation-recordings/${rid}/transcriptions`, {})).body.data.aiJobId as string;
    const r = await runJob(job, async (req) => {
      await c.post('/patients/me/consents/AUDIO_TRANSCRIPTION_PROCESSING/revoke');
      return sttResponse(req);
    });
    expect(String(r.outcome)).toMatch(/CONSENT_REVOKED|cancel/i);
    expect(await t.prisma.transcript.count({ where: { aiJobId: job } })).toBe(0);
  });

  it('08 결과 저장 직전 담당 관계 종료 → 저장 안 함(CARE_ASSIGNMENT_ENDED)', async () => {
    const { m } = await patient();
    const { rid } = await uploaded(m.patientId!);
    await t1.post(`/consultation-recordings/${rid}/finalize`);
    const job = (await t1.post(`/consultation-recordings/${rid}/transcriptions`, {})).body.data.aiJobId as string;
    const r = await runJob(job, async (req) => {
      await t.prisma.careAssignment.updateMany({ where: { patientId: m.patientId!, status: 'ACTIVE' }, data: { status: 'ENDED', endedAt: new Date(), endReason: 'TEST' } });
      return sttResponse(req);
    });
    expect(String(r.outcome)).toMatch(/CARE_ASSIGNMENT_ENDED/);
    expect(await t.prisma.transcript.count({ where: { aiJobId: job } })).toBe(0);
  });

  it('09 동의 없이는 전사 요청·전사 조회·음성 재생 불가(목적별 동의)', async () => {
    const { m, c, tid, rid } = await transcribed();
    await c.post('/patients/me/consents/CONSULTATION_TRANSCRIPT_STORAGE/revoke');
    expect((await t1.get(`/transcriptions/${tid}`)).status).toBe(403);
    await c.post('/patients/me/consents/AUDIO_STORAGE/revoke');
    // AUDIO_STORAGE 철회 즉시 원본 음성이 삭제 예약되어 재생·재전사가 막힌다(404·409)
    expect((await t1.get(`/consultation-recordings/${rid}/audio`)).status).toBe(404);
    expect((await t1.post(`/consultation-recordings/${rid}/transcriptions`, { retranscribe: true })).status).toBe(409);
    // AUDIO_STORAGE 철회 → 원본 음성 삭제 예약(정리 배치가 삭제)
    const rec = await t.prisma.consultationRecording.findUniqueOrThrow({ where: { id: rid } });
    expect(rec.deletionRequestedAt).not.toBeNull();
    expect(m.patientId).toBeTruthy();
  });

  // ── 검토 ────────────────────────────────────────────────────────────────

  it('10 Revision: 바뀐 세그먼트만 저장, AI 원문 보존, 동시 수정 충돌 409, 화자 수동 지정', async () => {
    const { tid } = await transcribed();
    const before = (await t1.get(`/transcriptions/${tid}`)).body.data;
    expect(before.currentRevision).toBe(0);
    const r1 = await t1.post(`/transcriptions/${tid}/revisions`, { baseRevision: 0, revisionType: 'TEXT_CORRECTION', reason: '숫자 확인', changes: [{ segmentIndex: 0, text: '열 번이 아니라 다섯 번 했습니다.' }] });
    expect(r1.status).toBe(201);
    expect(r1.body.data.currentRevision).toBe(1);
    expect(r1.body.data.segments[0]).toMatchObject({ text: '열 번이 아니라 다섯 번 했습니다.', aiText: before.segments[0].aiText, edited: true });
    // 같은 baseRevision으로 다른 사용자가 저장 → 충돌
    const conflict = await t1.post(`/transcriptions/${tid}/revisions`, { baseRevision: 0, revisionType: 'TEXT_CORRECTION', changes: [{ segmentIndex: 0, text: '다른 수정' }] });
    expect(conflict.status).toBe(409);
    const r2 = await t1.post(`/transcriptions/${tid}/revisions`, { baseRevision: 1, revisionType: 'SPEAKER_LABEL_UPDATE', changes: [{ segmentIndex: 0, speakerLabel: 'PATIENT' }] });
    expect(r2.body.data.segments[0]).toMatchObject({ speakerLabel: 'PATIENT', text: '열 번이 아니라 다섯 번 했습니다.' });
    const revs = (await t1.get(`/transcriptions/${tid}/revisions`)).body.data;
    expect(revs.map((r: { version: number }) => r.version)).toEqual([1, 2]);
    expect(revs[0].changes).toEqual([{ segmentIndex: 0, text: '열 번이 아니라 다섯 번 했습니다.' }]);
    expect((await t1.post(`/transcriptions/${tid}/revisions`, { baseRevision: 2, revisionType: 'TEXT_CORRECTION', changes: [{ segmentIndex: 999, text: 'x' }] })).status).toBe(422);
  });

  it('11 확정 전에는 STEP 15 입력을 만들 수 없고, 확정 후에는 검토본만 담긴다', async () => {
    const { tid } = await transcribed();
    expect((await t1.get(`/transcriptions/${tid}/reviewed-input`)).status).toBe(409);
    await t1.post(`/transcriptions/${tid}/revisions`, { baseRevision: 0, revisionType: 'TEXT_CORRECTION', changes: [{ segmentIndex: 0, text: '검토한 문장' }] });
    expect((await t1.post(`/transcriptions/${tid}/finalize`, { baseRevision: 1 })).status).toBe(400); // 중요 표현 확인 필수
    const fin = await t1.post(`/transcriptions/${tid}/finalize`, { baseRevision: 1, criticalTermsReviewed: true });
    expect(fin.status).toBe(200);
    expect(fin.body.data.reviewStatus).toBe('FINALIZED');
    expect((await t1.post(`/transcriptions/${tid}/revisions`, { baseRevision: 2, revisionType: 'TEXT_CORRECTION', changes: [{ segmentIndex: 0, text: 'x' }] })).status).toBe(409);
    const input = (await t1.get(`/transcriptions/${tid}/reviewed-input`)).body.data;
    expect(input).toMatchObject({ reviewStatus: 'FINALIZED', transcriptRevision: 2, sourceArtifactHash: sha(AUDIO) });
    expect(input.transcriptSegments[0]).toMatchObject({ text: '검토한 문장', edited: true });
    expect(input.qualitySummary.editedSegmentCount).toBe(1);
  });

  // ── 재생·삭제 ────────────────────────────────────────────────────────────

  it('12 음성 재생(인증 스트림·감사), 삭제 요청 → 진행 중 작업 취소·객체 삭제·이후 접근 404·늦은 결과 폐기', async () => {
    const { m } = await patient();
    const { rid, key } = await uploaded(m.patientId!);
    await t1.post(`/consultation-recordings/${rid}/finalize`);
    const play = await t1.get(`/consultation-recordings/${rid}/audio`);
    expect(play.status).toBe(200);
    expect(play.headers['cache-control']).toBe('no-store');
    expect(await t.prisma.auditLog.count({ where: { action: 'CONSULTATION_AUDIO_PLAYED', resourceId: rid } })).toBe(1);
    const job = (await t1.post(`/consultation-recordings/${rid}/transcriptions`, {})).body.data.aiJobId as string;
    let deletedDuringRun = false;
    const r = await runJob(job, async (req) => {
      const del = await t1.del(`/consultation-recordings/${rid}?includeTranscripts=true`);
      deletedDuringRun = del.status === 200;
      return sttResponse(req);
    });
    expect(deletedDuringRun).toBe(true);
    expect(String(r.outcome)).not.toBe('succeeded');
    expect(await t.prisma.transcript.count({ where: { recordingId: rid } })).toBe(0);
    expect(t.storage.objects.has(key)).toBe(false);
    const rec = (await t1.get(`/consultation-recordings/${rid}`)).body.data;
    expect(rec).toMatchObject({ status: 'DELETED', audioAvailable: false });
    expect((await t1.get(`/consultation-recordings/${rid}/audio`)).status).toBe(404);
  });

  it('13 서버 로그·감사 로그에 전사 원문이 남지 않는다', async () => {
    const { tid } = await transcribed();
    expect(tid).toBeTruthy();
    const text = FIXTURE.segments[0]!.text;
    expect(t.logs.join('\n')).not.toContain(text);
    const audits = await t.prisma.auditLog.findMany({ where: { organizationId: W.o.id }, select: { metadata: true } });
    expect(JSON.stringify(audits)).not.toContain(text);
  });
});
