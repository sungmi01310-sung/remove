/**
 * STEP 13 스트림 재생 도구 — 저장된(또는 합성) 프레임 스트림을 실시간 엔진에 같은 순서로 다시 넣어 결과를 재현한다.
 *
 *   yarn live:replay --synthetic 5            # 합성 5회 왕복을 만들어 재생(파일 저장: --save <path>)
 *   yarn live:replay <stream.json>            # 저장된 스트림 재생
 *   옵션: --frames-out <path>  프레임별 결과(시각·원본/평활 각도·각속도·상태·잠정 반복 수·품질)를 JSON으로 저장(그래프용)
 *         --drop <batchIdx,...>  해당 Batch를 누락시켜 공백 처리 재현
 *         --duplicate <batchIdx,...>  해당 Batch를 한 번 더 보냄(중복)
 *
 * 스트림 파일 형식: { exerciseType, side, batches: LiveFrame[][] } — 좌표는 합성 데이터만 저장한다(환자 좌표를 저장소에 커밋하지 않는다).
 * 서버를 거치지 않고 서버와 같은 런타임 클래스(LiveStreamRuntime)를 직접 사용하므로 결과가 결정적이다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadDemoDefinitions } from '../../../prisma/seed-exercise-analysis.js';
import type { ExerciseDefinitionConfig, LiveFrame } from '@remove/shared-types';
import { LiveStreamRuntime } from '../../../src/live-analysis/live-stream.js';
import { frameBatches, repsAngle } from '../synthetic-motion.js';

interface StreamFile {
  exerciseType: string;
  side: 'LEFT' | 'RIGHT';
  batches: LiveFrame[][];
}

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const list = (name: string) => new Set((opt(name) ?? '').split(',').filter(Boolean).map(Number));

let stream: StreamFile;
if (args.includes('--synthetic')) {
  const n = Number(opt('--synthetic') ?? 5);
  stream = { exerciseType: 'ELBOW_FLEXION_EXTENSION', side: 'LEFT', batches: frameBatches(repsAngle(n), 1000 + n * 2000 + 1500, 10, 5) };
} else {
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) throw new Error('usage: live:replay <stream.json> | --synthetic <n>');
  stream = JSON.parse(readFileSync(file, 'utf8')) as StreamFile;
}
const save = opt('--save');
if (save) writeFileSync(save, `${JSON.stringify(stream)}\n`);

const def = loadDemoDefinitions().get(stream.exerciseType);
if (!def) throw new Error(`unknown exerciseType ${stream.exerciseType}`);
const drop = list('--drop');
const dup = list('--duplicate');
const rt = new LiveStreamRuntime('00000000-0000-4000-8000-000000000000', 'org', 'patient', 1, 'replay', 'replay', def.config as unknown as ExerciseDefinitionConfig, stream.side, { queueMax: 8, batchesPerSecond: 1000 }, 0, {
  onOutput: () => undefined,
  onPressure: () => undefined,
  onDropped: () => undefined,
});
const reps: unknown[] = [];
const framesOut: Array<Record<string, number | string | null>> = [];
const acks: Record<string, number> = {};
let seq = 1;
stream.batches.forEach((frames, i) => {
  const s = seq++;
  if (drop.has(i)) return;
  const send = () => {
    const o = rt.process({ schemaVersion: '1.0', eventId: `replay-${String(s).padStart(6, '0')}`, liveSessionId: rt.liveSessionId, sessionGeneration: 1, streamEpoch: 1, sequenceNumber: s, sentAt: 0, frames });
    acks[o.status] = (acks[o.status] ?? 0) + 1;
    for (const f of o.output?.frames ?? []) framesOut.push({ t: f.captureTimestampMs, segmentId: f.segmentId, raw: f.rawAngle, smoothed: f.smoothedAngle, velocity: f.smoothedVelocity, state: f.state, count: rt.provisionalCount, quality: rt.engine.currentQuality.validRatio, reason: f.reason });
    for (const r of o.output?.repetitions ?? []) reps.push({ status: r.status, countedNumber: r.countedNumber, segmentId: r.segmentId, startedAtMs: Math.round(r.startedAtMs), endedAtMs: Math.round(r.endedAtMs), amplitudeDeg: r.amplitudeDeg && Math.round(r.amplitudeDeg * 10) / 10, reasons: r.reasons });
  };
  send();
  if (dup.has(i)) send();
});
const snap = rt.snapshot(false, stream.exerciseType);
const fo = opt('--frames-out');
if (fo) writeFileSync(fo, `${JSON.stringify({ source: 'LIVE_STREAM_RUNTIME_REPLAY', synthetic: true, frames: framesOut })}\n`);
process.stdout.write(
  `${JSON.stringify(
    {
      exerciseType: stream.exerciseType,
      batches: stream.batches.length,
      acks,
      provisionalRepetitionCount: snap.provisionalRepetitionCount,
      observedMovementRange: snap.observedMovementRange,
      missingSequenceCount: snap.missingSequenceCount,
      duplicateBatchCount: snap.duplicateBatchCount,
      repetitions: reps,
    },
    null,
    2,
  )}\n`,
);
