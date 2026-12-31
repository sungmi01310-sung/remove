/**
 * STEP 17 가상 환자 기록 생성기(테스트·데모·평가 공용).
 * 측정 결과의 형식은 계약 예시(packages/shared-types/contracts/fixtures)를 그대로 쓰고 값만 바꾼다.
 * 모든 값은 지어낸 것이며 실제 환자·실제 촬영·실제 모델 출력이 아니다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ConsentType, ExerciseMotionAnalysisOutput, GaitAnalysisOutput, PostureAnalysisOutput, TherapyNoteSectionKey, TherapyNoteSections } from '@remove/shared-types';
import type { Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import { loadDemoDefinitions } from './seed-exercise-analysis.js';

const CONTRACTS = path.resolve(import.meta.dirname, '..', '..', '..', 'packages', 'shared-types', 'contracts', 'fixtures', 'valid');
const payload = <T>(name: string): T => (JSON.parse(readFileSync(path.join(CONTRACTS, `${name}.json`), 'utf8')) as { payload: T }).payload;
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const json = (v: unknown) => v as Prisma.InputJsonValue;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** 한국 시간 기준 N일 전 오전 10시(+분). 오늘(0일 전)은 이미 지난 시각이 되도록 지금보다 조금 앞으로 둔다. */
export function daysAgo(days: number, minutes = 0, now = new Date(process.env.APP_FIXED_NOW ?? Date.now())): Date {
  const kst = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  const at = new Date(new Date(`${kst}T10:00:00+09:00`).getTime() - days * DAY_MS + minutes * MINUTE_MS);
  return at.getTime() < now.getTime() ? at : new Date(new Date(`${kst}T00:00:00+09:00`).getTime() + 1000);
}

export const COPILOT_CONSENTS = ['AI_COPILOT_RECORD_SYNTHESIS', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE'] as const satisfies readonly ConsentType[];
export type Review = 'REVIEWED' | 'REJECTED' | null;
export interface RecordOwner {
  organizationId: string;
  patientId: string;
  therapist: { membershipId: string; therapistId: string; userId: string };
}
export interface AnalysisOptions {
  review?: Review;
  quality?: string;
}
type Speaker = 'PATIENT' | 'THERAPIST' | 'UNKNOWN';

export function syntheticRecords(prisma: PrismaClient, o: RecordOwner) {
  const scope = { organizationId: o.organizationId, patientId: o.patientId };

  async function consent(...types: ConsentType[]) {
    for (const consentType of types) {
      const active = await prisma.consent.findFirst({ where: { ...scope, consentType, status: 'GRANTED' }, select: { id: true } });
      if (!active) await prisma.consent.create({ data: { ...scope, consentType, policyVersion: 'demo-policy-2026-12' } });
    }
  }

  /** 촬영 세션 → 분석 작업 → 실행 → 결과 → 검토. 실제 저장 경로와 같은 행을 만든다. */
  async function analysis(at: Date, session: Partial<Prisma.MotionSessionUncheckedCreateInput>, result: Omit<Prisma.AnalysisResultUncheckedCreateInput, 'organizationId' | 'patientId' | 'aiJobId' | 'executionId' | 'motionSessionId' | 'details'> & { details: object }, review: Review) {
    const pose = payload<PostureAnalysisOutput>('posture-analysis-output').provenance;
    const finishedAt = new Date(at.getTime() + 2 * MINUTE_MS);
    return prisma.$transaction(async (tx) => {
      const s = await tx.motionSession.create({
        data: {
          ...scope, status: 'COMPLETED', startedAt: at, endedAt: new Date(at.getTime() + 20_000), durationMs: 20_000, analysisConfigSnapshot: {}, idempotencyKey: `synthetic-${randomUUID()}`, sessionKind: 'POSE_CAPTURE',
          captureMode: 'WEBCAM', inferenceSource: 'SYNTHETIC_TEST', requestedByMembershipId: o.therapist.membershipId, modelName: pose.poseModelName, modelVariant: pose.poseModelVariant,
          modelFileVersion: pose.poseModelVersion, modelChecksum: pose.poseModelChecksum, coordinateSchemaVersion: pose.coordinateSchemaVersion, createdAt: at, ...session,
        },
      });
      const job = await tx.aIJob.create({
        data: {
          ...scope, requestedByUserId: o.therapist.userId, requestedByMembershipId: o.therapist.membershipId, jobType: result.analysisType, status: 'SUCCEEDED', motionSessionId: s.id, idempotencyKey: `synthetic-${randomUUID()}`,
          attempts: 1, progress: 100, startedAt: at, finishedAt, createdAt: at,
        },
      });
      const execution = await tx.aIExecution.create({ data: { organizationId: o.organizationId, aiJobId: job.id, operation: result.analysisType, attemptNumber: 1, status: 'SUCCEEDED', startedAt: at, finishedAt, latencyMs: 100, createdAt: at } });
      const row = await tx.analysisResult.create({ data: { ...result, ...scope, details: json(result.details), motionSessionId: s.id, aiJobId: job.id, executionId: execution.id, createdAt: finishedAt } });
      if (review) await tx.analysisResultReview.create({ data: { organizationId: o.organizationId, analysisResultId: row.id, reviewerMembershipId: o.therapist.membershipId, decision: review } });
      return row;
    });
  }

  const engine = (name: string, version: string) => ({ schemaVersion: '1.0', engineName: name, engineVersion: version, engineKind: 'GEOMETRY_ALGORITHM', qualityFlags: [], warnings: [], inferenceDurationMs: 0, totalProcessingDurationMs: 100 });

  /** values에 null을 주면 '측정하지 못함'이 된다. 주지 않은 지표는 계약 예시 값 그대로다. */
  async function posture(at: Date, values: Record<string, number | null> = {}, opts: AnalysisOptions & { view?: 'FRONT' | 'LEFT_SIDE' | 'RIGHT_SIDE'; edit?: (d: PostureAnalysisOutput) => void } = {}) {
    const d = payload<PostureAnalysisOutput>('posture-analysis-output');
    d.captureView = opts.view ?? 'FRONT';
    d.quality.status = (opts.quality ?? 'SUFFICIENT_DATA') as typeof d.quality.status;
    for (const m of d.metrics) {
      if (!(m.code in values)) continue;
      m.value = values[m.code]!;
      if (m.value === null) m.qualityStatus = 'UNAVAILABLE' as typeof m.qualityStatus;
    }
    opts.edit?.(d);
    return analysis(
      at,
      { captureView: d.captureView, captureProtocolVersion: d.captureProtocolVersion },
      {
        ...engine('posture-geometry', d.algorithmVersion), analysisType: 'POSTURE_ANALYSIS', metrics: json(d.metrics.map((m) => ({ code: m.code, value: m.value, unit: m.unit }))), algorithmVersion: d.algorithmVersion, metricDefinitionVersion: d.metricDefinitionVersion,
        qualityConfigVersion: d.qualityConfigVersion, captureProtocolVersion: d.captureProtocolVersion, captureView: d.captureView, qualityStatus: d.quality.status, inputManifestHash: d.inputManifestHash, configurationHash: d.configurationHash, details: d,
      },
      opts.review === undefined ? 'REVIEWED' : opts.review,
    );
  }

  async function gait(at: Date, values: { cadence?: number; steps?: number; mode?: 'OVERGROUND' | 'TREADMILL' } = {}, opts: AnalysisOptions = {}) {
    const d = payload<GaitAnalysisOutput>('gait-analysis-output');
    const { timeSeries: _series, ...details } = d as GaitAnalysisOutput & { timeSeries?: unknown };
    if (values.cadence !== undefined) {
      d.cadenceSummary.value = values.cadence;
      d.cadenceSummary.meanStepTimeMs = Math.round(60_000 / values.cadence);
    }
    if (values.steps !== undefined) d.stepSummary.estimatedStepCount = values.steps;
    if (values.mode) d.captureProtocol.walkingMode = values.mode;
    d.qualityStatus = (opts.quality ?? 'VALID') as typeof d.qualityStatus;
    details.qualityStatus = d.qualityStatus;
    const p = d.captureProtocol;
    return analysis(
      at,
      { captureView: p.captureView, captureProtocolVersion: p.captureProtocolVersion, walkingDirection: p.walkingDirection, walkingMode: p.walkingMode },
      {
        ...engine(d.engineName, d.algorithmVersion), analysisType: 'GAIT_ANALYSIS', metrics: [], algorithmVersion: d.algorithmVersion, captureProtocolVersion: p.captureProtocolVersion, captureView: p.captureView, walkingDirection: p.walkingDirection, walkingMode: p.walkingMode,
        qualityStatus: d.qualityStatus, inputManifestHash: d.inputArtifactHash, configurationHash: d.algorithmConfigHash, details,
      },
      opts.review === undefined ? 'REVIEWED' : opts.review,
    );
  }

  /** 기관의 팔꿈치 운동과 분석 정의(없으면 만든다) */
  async function elbowExercise() {
    const def = loadDemoDefinitions().get('ELBOW_FLEXION_EXTENSION')!;
    const found = await prisma.exerciseAnalysisDefinition.findFirst({ where: { organizationId: o.organizationId, exerciseType: 'ELBOW_FLEXION_EXTENSION', retiredAt: null }, select: { id: true, exerciseTemplateId: true } });
    if (found) return { definitionId: found.id, versionId: found.exerciseTemplateId, hash: def.configurationHash };
    const versionId = await exercise('[DEMO] 팔꿈치 굽힘·폄');
    const made = await prisma.exerciseAnalysisDefinition.create({
      data: { organizationId: o.organizationId, exerciseTemplateId: versionId, exerciseType: 'ELBOW_FLEXION_EXTENSION', definitionVersion: '1.0.0', schemaVersion: '1.0', config: json(def.config), configurationHash: def.configurationHash, thresholdSource: 'DEMO_ENGINEERING_CONFIG' },
    });
    return { definitionId: made.id, versionId, hash: def.configurationHash };
  }

  async function motion(at: Date, values: { repetitions?: number; maximumAngle?: number; side?: 'LEFT' | 'RIGHT' } = {}, opts: AnalysisOptions = {}) {
    const ex = await elbowExercise();
    const { timeSeries: _series, ...d } = payload<ExerciseMotionAnalysisOutput>('exercise-motion-analysis-output');
    const { repetitionSummary: reps, movementRangeSummary: range } = d;
    if (values.repetitions !== undefined) reps.repetitionCount = values.repetitions;
    if (values.maximumAngle !== undefined) {
      range.smoothed.maximumAngle = values.maximumAngle;
      range.smoothed.observedAngleRange = values.maximumAngle - range.smoothed.minimumAngle!;
    }
    if (values.side) {
      d.analyzedBodySide = values.side;
      d.captureProtocol.captureView = `${values.side}_SIDE`;
    }
    Object.assign(d, { definitionId: ex.definitionId, exerciseVersionId: ex.versionId, definitionHash: ex.hash, qualityStatus: opts.quality ?? 'VALID' });
    const view = d.captureProtocol.captureView;
    return analysis(
      at,
      { captureView: view, captureProtocolVersion: d.captureProtocol.captureProtocolVersion, analyzedBodySide: d.analyzedBodySide, exerciseTemplateId: ex.versionId },
      {
        ...engine(d.engineName, d.algorithmVersion), analysisType: 'MOTION_ANALYSIS', metrics: [], algorithmVersion: d.algorithmVersion, metricDefinitionVersion: '1.0.0', qualityConfigVersion: '1.0.0', captureProtocolVersion: d.captureProtocol.captureProtocolVersion,
        captureView: view, qualityStatus: d.qualityStatus, inputManifestHash: d.inputArtifactHash, configurationHash: ex.hash, details: d, exerciseType: d.exerciseType, analyzedBodySide: d.analyzedBodySide, exerciseDefinitionId: ex.definitionId,
        timeSeriesObjectKey: `synthetic/${randomUUID()}.json`, timeSeriesSha256: sha256('synthetic'), timeSeriesSizeBytes: 9,
      },
      opts.review === undefined ? 'REVIEWED' : opts.review,
    );
  }

  async function classification(at: Date) {
    return analysis(
      at,
      { captureView: 'LEFT_SIDE' },
      {
        schemaVersion: '1.0', engineName: 'exercise-classifier', engineVersion: '1.0.0', engineKind: 'AI_MODEL', modelName: 'synthetic-classifier', modelVersion: '0.0.1', qualityFlags: [], warnings: [], inferenceDurationMs: 1, totalProcessingDurationMs: 1,
        analysisType: 'EXERCISE_CLASSIFICATION', metrics: [], captureView: 'LEFT_SIDE', inputManifestHash: sha256('synthetic-input'), classificationModelId: 'synthetic-classifier-v0', classificationModelChecksum: sha256('synthetic-model'),
        classificationStatus: 'CLASSIFIED', predictedExerciseType: 'ELBOW_FLEXION_EXTENSION', details: { synthetic: true },
      },
      null,
    );
  }

  /** lines를 주면 전사본을, note를 주면 치료 일지를 함께 만든다 */
  async function consultation(at: Date, c: { lines?: [Speaker, string][]; finalized?: boolean; note?: Partial<Record<TherapyNoteSectionKey, string[]>>; approved?: boolean; title?: string } = {}) {
    const end = new Date(at.getTime() + 20 * MINUTE_MS);
    return prisma.$transaction(async (tx) => {
      const row = await tx.consultation.create({ data: { ...scope, therapistId: o.therapist.therapistId, title: c.title ?? null, status: 'COMPLETED', startedAt: at, endedAt: end, durationMs: 20 * MINUTE_MS, createdAt: at } });
      let transcriptId: string | null = null;
      if (c.lines) {
        const t = await tx.transcript.create({
          data: {
            organizationId: o.organizationId, consultationId: row.id, origin: 'SYNTHETIC', language: 'ko', transcriptText: c.lines.map(([, text]) => text).join(' '), status: 'COMPLETED', createdAt: end,
            ...(c.finalized === false ? { reviewStatus: 'AI_GENERATED' as const } : { reviewStatus: 'FINALIZED' as const, finalizedAt: end, finalizedByMembershipId: o.therapist.membershipId }),
          },
        });
        await tx.transcriptSegment.createMany({ data: c.lines.map(([speakerLabel, text], i) => ({ organizationId: o.organizationId, transcriptId: t.id, segmentIndex: i, startOffsetMs: i * 5000, endOffsetMs: i * 5000 + 4500, text, speakerLabel })) });
        transcriptId = t.id;
      }
      let noteId: string | null = null;
      if (c.note) {
        const section = (k: TherapyNoteSectionKey): TherapyNoteSections[TherapyNoteSectionKey] => {
          const items = (c.note![k] ?? []).map((text) => ({ text, factIds: [], origin: 'THERAPIST' as const, needsReview: false }));
          return { status: items.length ? 'DOCUMENTED' : 'NOT_DOCUMENTED', items };
        };
        const sections: TherapyNoteSections = { subjective: section('subjective'), objective: section('objective'), assessment: section('assessment'), plan: section('plan') };
        const note = await tx.therapyNote.create({
          data: { ...scope, consultationId: row.id, therapistId: o.therapist.therapistId, transcriptId, status: 'DRAFT', currentRevision: 1, createdAt: end },
        });
        const approved = c.approved !== false;
        await tx.therapyNoteRevision.create({ data: { organizationId: o.organizationId, noteId: note.id, version: 1, revisionType: approved ? 'APPROVED' : 'THERAPIST_EDIT', sections: json(sections), editedByMembershipId: o.therapist.membershipId, createdAt: end } });
        if (approved) await tx.therapyNote.update({ where: { id: note.id }, data: { status: 'APPROVED', approvedByUserId: o.therapist.userId, approvedByMembershipId: o.therapist.membershipId, approvedAt: end } });
        noteId = note.id;
      }
      return { id: row.id, transcriptId, noteId };
    });
  }

  async function exercise(title: string): Promise<string> {
    const code = `SYN_${randomUUID().slice(0, 8).toUpperCase()}`;
    const head = await prisma.exercise.create({ data: { organizationId: o.organizationId, code, title, category: 'STRENGTHENING', bodyRegion: 'ELBOW', status: 'PUBLISHED', latestPublishedVersion: 1 } });
    const v = await prisma.exerciseTemplate.create({
      data: {
        organizationId: o.organizationId, exerciseId: head.id, createdByUserId: o.therapist.userId, exerciseCode: code, version: 1, name: title, category: 'STRENGTHENING', analysisType: 'REPETITION_COUNT', requiredLandmarks: [], analysisConfig: { demoOnly: true },
        isDemo: true, versionStatus: 'PUBLISHED', publishedAt: new Date(),
      },
    });
    return v.id;
  }

  async function plan(at: Date, title: string, exerciseTitles: string[] = ['[DEMO] 팔꿈치 굽힘·폄']) {
    const versions = await Promise.all(exerciseTitles.map((t) => exercise(t)));
    const day = new Date(`${at.toISOString().slice(0, 10)}T00:00:00Z`);
    // 환자마다 진행 중 계획은 하나뿐이다. 이미 있으면 끝난 계획으로 만든다
    const status = (await prisma.rehabPlan.count({ where: { ...scope, status: 'ACTIVE' } })) ? 'COMPLETED' : 'ACTIVE';
    return prisma.$transaction(async (tx) => {
      const p = await tx.rehabPlan.create({
        data: {
          ...scope, therapistId: o.therapist.therapistId, title, status, startDate: day, endDate: new Date(day.getTime() + 60 * DAY_MS), activatedAt: at, createdAt: at, ...(status === 'COMPLETED' ? { completedAt: new Date() } : {}),
        },
      });
      await tx.rehabPlanItem.createMany({
        data: versions.map((v, i) => ({ organizationId: o.organizationId, rehabPlanId: p.id, exerciseTemplateId: v, sortOrder: i, targetRepetitions: 10, targetSets: 2, analysisConfigSnapshot: {}, scheduleDays: [1, 2, 3, 4, 5, 6, 7] })),
      });
      const items = await tx.rehabPlanItem.findMany({ where: { rehabPlanId: p.id }, orderBy: { sortOrder: 'asc' } });
      const version = await tx.rehabPlanVersion.create({ data: { organizationId: o.organizationId, rehabPlanId: p.id, version: 1, snapshot: { synthetic: true }, createdByMembershipId: o.therapist.membershipId } });
      return { id: p.id, versionId: version.id, items };
    });
  }
  type Plan = Awaited<ReturnType<typeof plan>>;

  /** 환자가 직접 입력한 수행 기록 */
  async function session(p: Plan, at: Date, repetitions: number | null, status: 'COMPLETED' | 'PARTIAL' | 'SKIPPED' = 'COMPLETED') {
    return prisma.$transaction(async (tx) => {
      const schedule = await tx.exerciseSchedule.create({
        data: { ...scope, rehabPlanId: p.id, rehabPlanVersionId: p.versionId, scheduledDate: new Date(`${new Date(at.getTime() + 9 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`), timezone: 'Asia/Seoul', status: 'COMPLETED', startedAt: at, completedAt: new Date(at.getTime() + 10 * MINUTE_MS) },
      });
      const s = await tx.exerciseSession.create({ data: { ...scope, rehabPlanId: p.id, rehabPlanVersionId: p.versionId, exerciseScheduleId: schedule.id, startedAt: at, clientRequestId: randomUUID(), createdAt: at } });
      const [item] = p.items;
      await tx.exercisePerformance.create({
        data: {
          organizationId: o.organizationId, exerciseSessionId: s.id, rehabPlanId: p.id, rehabPlanItemId: item!.id, exerciseVersionId: item!.exerciseTemplateId, targetTypeSnapshot: 'REPETITION', targetSetsSnapshot: 2, targetRepetitionsSnapshot: 10,
          completedSets: repetitions === null ? null : 2, completedRepetitions: repetitions, completionStatus: status, clientRequestId: randomUUID(), recordedAt: at,
        },
      });
      return tx.exerciseSession.update({ where: { id: s.id }, data: { status: 'COMPLETED', endedAt: new Date(at.getTime() + 10 * MINUTE_MS) } });
    });
  }

  /** 기본 묶음: 자세 2회·보행 2회·운동 분석 1회·상담 2회(일지 포함)·계획과 수행 기록 */
  async function standard(opts: { consent?: boolean } = {}) {
    if (opts.consent !== false) await consent(...COPILOT_CONSENTS);
    const p = await plan(daysAgo(20), '[DEMO] 팔 운동 계획');
    return {
      plan: p,
      posture: [await posture(daysAgo(20), { SHOULDER_TILT_DEG: 5.2 }), await posture(daysAgo(3), { SHOULDER_TILT_DEG: 3.4 })],
      gait: [await gait(daysAgo(18), { cadence: 96 }), await gait(daysAgo(4), { cadence: 104 })],
      motion: [await motion(daysAgo(5), { repetitions: 8 })],
      consultations: [
        await consultation(daysAgo(14), {
          lines: [['PATIENT', '팔을 들 때 어깨가 조금 뻐근해요.'], ['THERAPIST', '집에서 하던 운동은 그대로 이어 가 주세요.']],
          note: { subjective: ['팔을 들 때 어깨가 뻐근하다고 말함.'], plan: ['가정 운동을 그대로 유지하기로 함.'] },
        }),
        await consultation(daysAgo(2), {
          lines: [['PATIENT', '지난주보다 팔을 들기가 편해졌어요.'], ['PATIENT', '운동은 하루에 한 번씩 했어요.'], ['THERAPIST', '다음 방문 때 자세 촬영을 다시 하겠습니다.']],
          note: { subjective: ['팔을 들기가 편해졌다고 말함.', '운동을 하루 한 번 했다고 말함.'], objective: ['팔을 옆으로 드는 동작을 10회 수행함.'], plan: ['다음 방문 때 자세 촬영을 다시 하기로 함.'] },
        }),
      ],
      sessions: [await session(p, daysAgo(6), 18), await session(p, daysAgo(1), 20)],
    };
  }

  return { consent, posture, gait, motion, classification, consultation, plan, session, exercise, standard };
}
export type SyntheticRecords = ReturnType<typeof syntheticRecords>;
