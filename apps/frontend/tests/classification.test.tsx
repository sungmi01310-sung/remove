/** STEP 11 운동 종류 분류 화면 단위 테스트(표시 규칙·개발용 수집 도구). 분류 계산은 서버 학습 모델 — 여기서는 표시·검증만. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLASSIFICATION_CLASSES, CLASSIFICATION_STATUSES, type ExerciseClassificationOutput } from "@remove/shared-types";
import { DEV_EXPORT_FORMAT, buildDevExport, validateDevMeta, type DevCaptureMeta } from "@/features/exercise-classification/dataset-capture";
import { CLASS_LABEL, MATCH_LABEL, NEXT_ACTION_LABEL, STATUS_LABEL, flagText, statusTone } from "@/features/exercise-classification/labels";

const FIXTURE = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../../packages/shared-types/contracts/fixtures/valid/exercise-classification-output.json"), "utf8")).payload as ExerciseClassificationOutput;

const META: DevCaptureMeta = { pseudonymousParticipantId: "DEV-P001", recordingId: "DEV-R0001", label: "ELBOW_FLEXION_EXTENSION", bodySide: "LEFT", captureView: "LEFT_SIDE", source: "CONSENTED_DEMO", consentReference: "TRAIN-CONSENT-1", licenseReference: "" };

describe("분류 결과 표시 문구", () => {
  it("모든 학습 클래스·판정 상태에 문구가 있고, 진단·점수·처방 표현이 없다", () => {
    for (const c of CLASSIFICATION_CLASSES) expect(CLASS_LABEL[c]).toBeTruthy();
    for (const s of CLASSIFICATION_STATUSES) expect(STATUS_LABEL[s]).toBeTruthy();
    const all = [...Object.values(CLASS_LABEL), ...Object.values(STATUS_LABEL), ...Object.values(NEXT_ACTION_LABEL), ...Object.values(MATCH_LABEL), ...FIXTURE.limitations.map(flagText), ...FIXTURE.qualityFlags.map(flagText)].join(" ");
    expect(all).not.toMatch(/정상|비정상|진단합니다|처방|위험|잘못된 운동|정확도 점수/);
  });

  it("OTHER_MOTION(학습된 기타 동작)과 UNKNOWN(사후 판정)을 다른 문구로 구분", () => {
    expect(CLASS_LABEL.OTHER_MOTION).toContain("학습된");
    expect(STATUS_LABEL.UNKNOWN).toContain("학습 범위 밖");
    expect(statusTone("CLASSIFIED")).toBe("success");
    expect(statusTone("UNKNOWN")).toBe("neutral");
  });

  it("실제 모델 출력 Fixture: Synthetic 전용·실험용 표시 플래그를 사람이 읽을 수 있는 문구로", () => {
    expect(FIXTURE.qualityFlags).toEqual(expect.arrayContaining(["EXPERIMENTAL_MODEL", "SYNTHETIC_TRAINING_ONLY"]));
    expect(flagText("SYNTHETIC_TRAINING_ONLY")).toContain("Synthetic");
    expect(flagText("UNSEEN_CODE")).toBe("UNSEEN_CODE");
  });
});

describe("개발용 데이터 수집 도구", () => {
  it("가명 ID 형식만 허용(이름·이메일 거부), 출처별 동의·라이선스 참조 필수", () => {
    expect(validateDevMeta(META)).toEqual([]);
    expect(validateDevMeta({ ...META, pseudonymousParticipantId: "홍길동" }).length).toBe(1);
    expect(validateDevMeta({ ...META, pseudonymousParticipantId: "a@example.test" }).length).toBe(1);
    expect(validateDevMeta({ ...META, consentReference: "" })[0]).toContain("학습 동의");
    expect(validateDevMeta({ ...META, source: "LICENSED_PUBLIC_DATASET", licenseReference: "" })[0]).toContain("라이선스");
    expect(validateDevMeta({ ...META, label: "SQUAT" })[0]).toContain("라벨");
  });

  it("내보내기 파일: 좌표·메타데이터만(World 좌표·영상 없음), 형식 버전 고정", () => {
    const frame = { frameIndex: 0, relativeTimeMs: 0, sourceMediaTimeMs: null, inferenceDurationMs: 9, frameWidth: 1280, frameHeight: 720, detectedPoseCount: 1, normalized: Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.9, 0.9] as [number, number, number, number, number]), world: Array.from({ length: 33 }, () => [0, 0, 0, 0.9, 0.9] as [number, number, number, number, number]), qualityFlags: [], segmentIndex: 0 };
    const out = buildDevExport(META, [frame], { variant: "FULL", checksum: "a".repeat(64) }, { start: 1000, end: 9000 });
    expect(out.format).toBe(DEV_EXPORT_FORMAT);
    expect(out.frames[0]!.world).toBeNull();
    expect(out.metadata).toMatchObject({ pseudonymousParticipantId: "DEV-P001", source: "CONSENTED_DEMO", consentReference: "TRAIN-CONSENT-1", licenseReference: null, activeStartMs: 1000, activeEndMs: 9000 });
    expect(JSON.stringify(out)).not.toMatch(/data:image|base64|email|phone/);
  });
});
