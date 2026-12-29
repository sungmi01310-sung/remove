/**
 * STEP 10 운동 동작 분석 Seed (멱등: 고정 UUID + upsert(update: {}) — 기존 행을 덮어쓰지 않는다)
 *
 * - 분석 정의: packages/shared-types/contracts/exercise-demo-definitions.json(Python registry에서 생성)을 그대로 저장.
 *   threshold_source = DEMO_ENGINEERING_CONFIG(엔지니어링 설정값 — 임상 기준·치료 목표 아님). 해시는 저장 전에 다시 계산해 확인.
 * - 운동 연결: 기존 DEMO_ARM_MOTION(팔꿈치)·DEMO_KNEE_MOTION(앉은 자세 무릎 펴기)은 그대로 두고 정의만 연결한다.
 *   옆으로 팔 들기는 기존 운동이 없어 DEMO_LATERAL_ARM_RAISE를 새로 만든다(중복 생성하지 않음).
 * - Reference: SYNTHETIC_REFERENCE(수학적 코사인 곡선) — 실제 사람의 동작이 아니며 TECHNICAL_DEMO_ONLY로만 표시한다.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { canonicalJson } from '@remove/shared-types';
import type { PrismaClient, Prisma } from '../src/generated/prisma/client.js';

const uid = (group: string, n: number) => `0de30000-0000-7000-8${group}-${n.toString(16).padStart(12, '0')}`;
const ORG_A = uid('001', 1);
const ORG_B = uid('001', 2);
const TEMPLATE = (n: number) => uid('008', n);
export const EXERCISE_ANALYSIS_IDS = {
  lateralTemplate: uid('01e', 1),
  definition: (n: number) => uid('01f', n),
  reference: (n: number) => uid('020', n),
};

type DefinitionFile = { definitions: { exerciseType: string; configurationHash: string; config: Record<string, unknown> }[] };
const DEFINITIONS_PATH = path.resolve(import.meta.dirname, '..', '..', '..', 'packages', 'shared-types', 'contracts', 'exercise-demo-definitions.json');
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

export function loadDemoDefinitions(): Map<string, { configurationHash: string; config: Record<string, unknown> }> {
  const file = JSON.parse(readFileSync(DEFINITIONS_PATH, 'utf8')) as DefinitionFile;
  const out = new Map<string, { configurationHash: string; config: Record<string, unknown> }>();
  for (const d of file.definitions) {
    if (sha256(canonicalJson(d.config)) !== d.configurationHash) throw new Error(`definition hash mismatch: ${d.exerciseType}`);
    out.set(d.exerciseType, { configurationHash: d.configurationHash, config: d.config });
  }
  return out;
}

/** 합성 Reference 곡선: 코사인 상승(1 s) → 유지(0.5 s) → 코사인 하강(1 s), 50 ms 간격. 실제 동작 아님 */
export function syntheticReferenceSamples(low: number, high: number, intervalMs = 50): number[] {
  const up = 1000;
  const hold = 500;
  const down = 1000;
  const total = up + hold + down;
  const out: number[] = [];
  for (let t = 0; t <= total + 1e-9; t += intervalMs) {
    let v: number;
    if (t < up) v = low + ((high - low) * (1 - Math.cos((Math.PI * t) / up))) / 2;
    else if (t < up + hold) v = high;
    else v = high - ((high - low) * (1 - Math.cos((Math.PI * (t - up - hold)) / down))) / 2;
    out.push(Math.round(v * 1e6) / 1e6);
  }
  return out;
}

export const referenceChecksum = (angleMetric: string, samples: number[], samplingIntervalMs: number) =>
  sha256(canonicalJson({ angleMetric, samples, samplingIntervalMs }));

const SYNTHETIC_RANGE: Record<string, [number, number]> = {
  ELBOW_FLEXION_EXTENSION: [10, 120],
  KNEE_FLEXION_EXTENSION: [90, 10],
  LATERAL_ARM_RAISE: [10, 95],
};

export async function seedExerciseAnalysis(prisma: PrismaClient): Promise<Record<string, number>> {
  const defs = loadDemoDefinitions();

  // ── 옆으로 팔 들기(신규 운동 — 기존 운동 목록에 없음) ──
  const head = await prisma.exercise.upsert({
    where: { organizationId_code: { organizationId: ORG_A, code: 'DEMO_LATERAL_ARM_RAISE' } },
    update: {},
    create: {
      organizationId: ORG_A,
      code: 'DEMO_LATERAL_ARM_RAISE',
      title: '[DEMO] 옆으로 팔 들기',
      category: 'UPPER_BODY',
      bodyRegion: 'SHOULDER',
      status: 'PUBLISHED',
      latestPublishedVersion: 1,
    },
  });
  await prisma.exerciseTemplate.upsert({
    where: { id: EXERCISE_ANALYSIS_IDS.lateralTemplate },
    update: {},
    create: {
      id: EXERCISE_ANALYSIS_IDS.lateralTemplate,
      exerciseId: head.id,
      versionStatus: 'PUBLISHED',
      publishedAt: new Date('2027-01-01T00:00:00Z'),
      organizationId: ORG_A,
      createdByUserId: uid('002', 2),
      exerciseCode: 'DEMO_LATERAL_ARM_RAISE',
      name: '[DEMO] 옆으로 팔 들기',
      description: '시연용 예시 설정입니다. 실제 치료 처방·치료 기준이 아닙니다. 정면 촬영에서 몸통-위팔 2D 투영 각도를 봅니다(어깨 외전 각도와 같지 않음).',
      category: 'UPPER_BODY',
      analysisType: 'REPETITION_COUNT',
      requiredLandmarks: [23, 11, 13, 24, 12, 14],
      analysisConfig: { schemaVersion: '1', exerciseAnalysisType: 'LATERAL_ARM_RAISE', captureDirection: 'FRONT', demoOnly: true } satisfies Prisma.InputJsonObject,
      isDemo: true,
    },
  });

  // ── 분석 정의(운동 버전별 1개) ──
  const links = [
    { n: 1, org: ORG_A, template: TEMPLATE(1), type: 'ELBOW_FLEXION_EXTENSION' },
    { n: 2, org: ORG_A, template: TEMPLATE(2), type: 'KNEE_FLEXION_EXTENSION' },
    { n: 3, org: ORG_A, template: EXERCISE_ANALYSIS_IDS.lateralTemplate, type: 'LATERAL_ARM_RAISE' },
    { n: 4, org: ORG_B, template: TEMPLATE(4), type: 'ELBOW_FLEXION_EXTENSION' },
  ] as const;
  let refN = 0;
  for (const l of links) {
    const d = defs.get(l.type);
    if (!d) throw new Error(`missing demo definition: ${l.type}`);
    const cfg = d.config as { analysisDefinitionVersion: string; schemaVersion: string; thresholdSource: string; primaryMetric: string; angleConvention: string; supportedCaptureViews: Record<string, string[]>; smoothing: Record<string, unknown> };
    await prisma.exerciseAnalysisDefinition.upsert({
      where: { id: EXERCISE_ANALYSIS_IDS.definition(l.n) },
      update: {},
      create: {
        id: EXERCISE_ANALYSIS_IDS.definition(l.n),
        organizationId: l.org,
        exerciseTemplateId: l.template,
        exerciseType: l.type,
        definitionVersion: cfg.analysisDefinitionVersion,
        schemaVersion: cfg.schemaVersion,
        config: d.config as Prisma.InputJsonObject,
        configurationHash: d.configurationHash,
        thresholdSource: cfg.thresholdSource,
      },
    });
    // ── 합성 Reference(측면 × 지원 촬영 방향) ──
    const [low, high] = SYNTHETIC_RANGE[l.type]!;
    const samples = syntheticReferenceSamples(low, high, 50);
    for (const side of ['LEFT', 'RIGHT'] as const) {
      for (const view of cfg.supportedCaptureViews[side] ?? []) {
        refN += 1;
        await prisma.exerciseReferenceMotion.upsert({
          where: { id: EXERCISE_ANALYSIS_IDS.reference(l.n * 10 + refN) },
          update: {},
          create: {
            id: EXERCISE_ANALYSIS_IDS.reference(l.n * 10 + refN),
            organizationId: l.org,
            exerciseTemplateId: l.template,
            definitionId: EXERCISE_ANALYSIS_IDS.definition(l.n),
            exerciseType: l.type,
            referenceVersion: 1,
            bodySide: side,
            captureView: view,
            angleMetric: cfg.primaryMetric,
            angleConvention: cfg.angleConvention,
            coordinateSystem: 'IMAGE_CARTESIAN_PX',
            samplingIntervalMs: 50,
            samples,
            smoothingConfig: { method: 'NONE', note: 'SYNTHETIC_COSINE_PROFILE' },
            algorithmVersion: '1.0.0',
            source: 'SYNTHETIC_REFERENCE',
            checksum: referenceChecksum(cfg.primaryMetric, samples, 50),
            approvalStatus: 'TECHNICAL_DEMO_ONLY',
          },
        });
      }
    }
    refN = 0;
  }
  return {
    exerciseAnalysisDefinitions: await prisma.exerciseAnalysisDefinition.count(),
    exerciseReferenceMotions: await prisma.exerciseReferenceMotion.count(),
  };
}
