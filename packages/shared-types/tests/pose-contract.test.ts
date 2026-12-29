import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { POSE_CONNECTIONS, POSE_LANDMARK_COUNT, POSE_LANDMARK_NAMES, POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256, POSE_SDK_VERSION } from '../src/pose.js';

const json = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'contracts', 'pose-landmarks.json'), 'utf8')) as {
  landmarks: Array<{ index: number; name: string }>;
  connections: number[][];
};

describe('Pose Landmark 계약 (STEP 08)', () => {
  it('33개 관절 이름·인덱스가 공식 계약 파일과 같다', () => {
    expect(POSE_LANDMARK_NAMES).toHaveLength(POSE_LANDMARK_COUNT);
    expect(json.landmarks.map((l) => l.name)).toEqual([...POSE_LANDMARK_NAMES]);
    expect(json.landmarks.map((l) => l.index)).toEqual(POSE_LANDMARK_NAMES.map((_, i) => i));
  });

  it('연결선이 계약 파일과 같고 모든 인덱스가 0~32 범위다', () => {
    expect(POSE_CONNECTIONS.map((c) => [...c])).toEqual(json.connections);
    for (const [a, b] of POSE_CONNECTIONS) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(POSE_LANDMARK_COUNT);
    }
  });

  it('좌우 관절은 이름 쌍이 대칭이다(해부학적 좌우)', () => {
    const left = POSE_LANDMARK_NAMES.filter((n) => n.startsWith('LEFT_')).map((n) => n.slice(5));
    const right = POSE_LANDMARK_NAMES.filter((n) => n.startsWith('RIGHT_')).map((n) => n.slice(6));
    expect(left).toEqual(right);
  });
});

describe('고정 모델 정보 ↔ scripts/pose-models.manifest.json', () => {
  const manifest = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'pose-models.manifest.json'), 'utf8')) as {
    sdk: { version: string };
    models: Record<string, { sha256: string }>;
    modelInfo: { name: string; modelVersion: string };
  };
  it('모델 이름·버전·SDK·체크섬이 같다(서버는 이 목록에 없는 모델 기록을 거부)', () => {
    expect(POSE_MODEL_NAME).toBe(manifest.modelInfo.name);
    expect(POSE_MODEL_FILE_VERSION).toBe(manifest.modelInfo.modelVersion);
    expect(POSE_SDK_VERSION).toBe(manifest.sdk.version);
    for (const [variant, sha] of Object.entries(POSE_MODEL_SHA256)) expect(sha).toBe(manifest.models[variant.toLowerCase()]!.sha256);
  });
});
