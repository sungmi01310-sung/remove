"""Dataset Manifest·버전 관리.

- 같은 datasetVersion의 내용이 조용히 바뀌지 않도록 contentChecksum(샘플 목록 canonical JSON)과
  파일별 SHA-256을 기록하고 학습 전에 다시 검증한다. 내용이 바뀌면 새 버전을 발급해야 한다.
- Manifest에는 개인 식별 정보가 없다(가명 참여자 ID만). 실제 좌표·영상 파일은 datasets/local(.gitignore)에만 둔다.
"""

from __future__ import annotations

import datetime as dt
import json
from collections import Counter
from pathlib import Path

import numpy as np

from app.ml.exercise_classification.constants import (
    CLASS_CODES,
    CLASS_MAPPING_HASH,
    FEATURE_VERSION,
    SEQUENCE_DEFAULTS,
    canonical_json,
    sha256_text,
)
from training.exercise_classification.data import synthetic
from training.exercise_classification.data.recordings import (
    frames_checksum,
    read_recording,
    validate_recording,
    write_recording,
)

SCHEMA_VERSION = "1"
DATASETS_ROOT = Path(__file__).resolve().parents[3] / "datasets"


class ManifestError(ValueError):
    pass


def content_checksum(samples: list[dict]) -> str:
    return sha256_text(canonical_json(sorted(samples, key=lambda s: s["sampleId"])))


def finalize_manifest(m: dict) -> dict:
    body = {k: v for k, v in m.items() if k not in ("checksum", "createdAt")}
    m["checksum"] = sha256_text(canonical_json(body))
    return m


def build_manifest(version: str, samples: list[dict], sources: list[dict], generator: dict | None) -> dict:
    train = [s for s in samples if s["role"] == "TRAINING"]
    m = {
        "datasetVersion": version,
        "schemaVersion": SCHEMA_VERSION,
        "featureVersion": FEATURE_VERSION,
        "createdAt": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "generator": generator,
        "sources": sources,
        "classMapping": {str(i): c for i, c in enumerate(CLASS_CODES)},
        "classMappingHash": CLASS_MAPPING_HASH,
        "participantCount": len({s["participantId"] for s in samples}),
        "recordingCount": len(train),
        "unknownEvalRecordingCount": len(samples) - len(train),
        "sampleCount": len(samples),
        "sourceDistribution": dict(Counter(s["source"] for s in samples)),
        "classDistribution": {c: sum(1 for s in train if s["label"] == c) for c in CLASS_CODES},
        "subtypeDistribution": dict(sorted(Counter(s["subtype"] for s in samples).items())),
        "captureViewDistribution": dict(sorted(Counter(s["captureView"] for s in samples).items())),
        "poseModelVersions": sorted({f"{s['modelName']}:{s['modelVersion']}" for s in samples}),
        "preprocessingConfig": dict(SEQUENCE_DEFAULTS),
        "splitManifestHash": None,
        "contentChecksum": content_checksum(samples),
        "samples": sorted(samples, key=lambda s: s["sampleId"]),
    }
    return finalize_manifest(m)


def sample_entry(rec: dict, file_rel: str, file_sha: str, role: str) -> dict:
    return {
        "sampleId": rec["sampleId"],
        "recordingId": rec["recordingId"],
        "parentSampleId": rec["parentSampleId"],
        "participantId": rec["pseudonymousParticipantId"],
        "source": rec["source"],
        "label": rec["label"],
        "role": role,
        "subtype": rec.get("subtype"),
        "captureView": rec["captureView"],
        "bodySide": rec["bodySide"],
        "posture": rec.get("posture"),
        "activeStartMs": rec.get("activeStartMs"),
        "activeEndMs": rec.get("activeEndMs"),
        "modelName": rec["modelName"],
        "modelVersion": rec["modelVersion"],
        "frameCount": rec["frameCount"],
        "recordingDurationMs": rec["recordingDurationMs"],
        "effectiveFps": rec["effectiveFps"],
        "artifactChecksum": rec["artifactChecksum"],
        "file": file_rel,
        "fileSha256": file_sha,
    }


def finish_recording(
    raw: dict,
    participant: str,
    source: str,
    protocol: str,
    model: tuple[str, str],
    consent: str | None,
    license_ref: str | None,
    idx: int,
) -> dict:
    frames = raw["frames"]
    t = [f["relativeTimeMs"] for f in frames]
    dur = float(t[-1] - t[0]) if len(t) > 1 else 0.0
    rec = {
        "sampleId": raw["recordingId"],
        "pseudonymousParticipantId": participant,
        "recordingId": raw["recordingId"],
        "parentSampleId": raw["recordingId"],
        "source": source,
        "label": raw["label"],
        "subtype": raw.get("subtype"),
        "bodySide": raw["bodySide"],
        "captureView": raw["captureView"],
        "posture": raw.get("posture"),
        "captureProtocol": protocol,
        "captureTimestamp": (dt.datetime(2027, 1, 1, tzinfo=dt.UTC) + dt.timedelta(minutes=idx)).isoformat(),
        "recordingDurationMs": round(dur, 3),
        "frameCount": len(frames),
        "effectiveFps": round((len(frames) - 1) / (dur / 1000.0), 3) if dur > 0 else None,
        "modelName": model[0],
        "modelVersion": model[1],
        "consentReference": consent,
        "licenseReference": license_ref,
        "activeStartMs": raw.get("activeStartMs"),
        "activeEndMs": raw.get("activeEndMs"),
        "frames": frames,
    }
    rec["artifactChecksum"] = frames_checksum(frames, None)
    return rec


def generate_synthetic_dataset(
    version: str,
    seed: int,
    participants: int,
    recordings_per_class: int,
    root: Path | None = None,
    duration_range: tuple[float, float] = (8.0, 14.0),
) -> dict:
    """수학적 Synthetic 데이터셋 생성(결정적). 참여자마다 클래스별 녹화 + Unknown 평가용 미지원 동작 1개."""
    root = root or DATASETS_ROOT
    rng = np.random.default_rng(seed)
    out_dir = root / "local" / version
    if out_dir.exists() and any(out_dir.iterdir()):
        raise ManifestError(f"dataset version already exists: {version} (새 버전을 발급하세요)")
    samples: list[dict] = []
    idx = 0
    for p in range(participants):
        pid = f"SYN-P{p:03d}"
        prof = synthetic.make_profile(pid, rng)
        plan: list[tuple[str, str, str]] = []
        for label, subs in synthetic.CLASS_SUBTYPES.items():
            for k in range(recordings_per_class):
                plan.append(("TRAINING", label, subs[(k + p) % len(subs)]))
        plan.append(("UNKNOWN_EVAL", "UNKNOWN_EVAL", synthetic.UNKNOWN_SUBTYPES[p % len(synthetic.UNKNOWN_SUBTYPES)]))
        for role, label, sub in plan:
            rid = f"SYN-{version}-R{idx:05d}"
            view = synthetic.VIEWS[(idx + p) % len(synthetic.VIEWS)]  # 클래스와 무관하게 방향 순환(촬영 방향 단서 방지)
            raw = synthetic.generate_recording(
                rng, prof, label, sub, rid, view=view, duration_s=float(rng.uniform(*duration_range))
            )
            rec = finish_recording(
                raw,
                pid,
                "SYNTHETIC",
                "STEP11_SYNTHETIC_1",
                ("SYNTHETIC_GENERATOR", synthetic.GENERATOR_VERSION),
                None,
                "SYNTHETIC_GENERATED",
                idx,
            )
            errs = validate_recording(rec)
            if errs:
                raise ManifestError(f"{rid}: {errs}")
            rel = f"local/{version}/recordings/{rid}.json.gz"
            sha = write_recording(rec, root / rel)
            samples.append(sample_entry(rec, rel, sha, role))
            idx += 1
    sources = [
        {
            "source": "SYNTHETIC",
            "description": f"수학적 골격 운동 생성기 v{synthetic.GENERATOR_VERSION}(seed {seed}) — 실제 사람 아님",
            "license": "SYNTHETIC_GENERATED",
        }
    ]
    m = build_manifest(
        version,
        samples,
        sources,
        {
            "name": "synthetic",
            "version": synthetic.GENERATOR_VERSION,
            "seed": seed,
            "participants": participants,
            "recordingsPerClass": recordings_per_class,
        },
    )
    write_manifest(m, root)
    return m


def _participant_recordings(args: tuple) -> list[dict]:
    """참여자 한 명의 녹화(별도 프로세스). 난수는 (seed, 참여자 번호)로 정해 병렬 실행 수와 결과가 무관하다."""
    version, seed, p, per_class, root, duration_range = args
    rng = np.random.default_rng([seed, p])
    pid = f"SYN2-P{p:03d}"
    prof = synthetic.make_profile(pid, rng)
    plan = [
        ("TRAINING", label, subs[(k + p) % len(subs)])
        for label, subs in synthetic.CLASS_SUBTYPES.items()
        for k in range(per_class)
    ]
    for subs in (synthetic.UNKNOWN_SUBTYPES, synthetic.UNKNOWN_TEST_SUBTYPES):
        plan += [("UNKNOWN_EVAL", "UNKNOWN_EVAL", subs[(2 * p + k) % len(subs)]) for k in range(2)]
    out = []
    for j, (role, label, sub) in enumerate(plan):
        idx = p * len(plan) + j
        rid = f"SYN-{version}-R{idx:05d}"
        view = synthetic.VIEWS[(j + p) % len(synthetic.VIEWS)]
        raw = synthetic.generate_recording(
            rng, prof, label, sub, rid, view=view, duration_s=float(rng.uniform(*duration_range))
        )
        rec = finish_recording(
            raw,
            pid,
            "SYNTHETIC",
            "STEP20_SYNTHETIC_2",
            ("SYNTHETIC_GENERATOR", "1.1.0"),
            None,
            "SYNTHETIC_GENERATED",
            idx,
        )
        errs = validate_recording(rec)
        if errs:
            raise ManifestError(f"{rid}: {errs}")
        rel = f"local/{version}/recordings/{rid}.json.gz"
        out.append(sample_entry(rec, rel, write_recording(rec, root / rel), role))
    return out


def generate_synthetic_dataset_v2(
    version: str,
    seed: int,
    participants: int,
    recordings_per_class: int = 2,
    root: Path | None = None,
    duration_range: tuple[float, float] = (8.0, 14.0),
    workers: int = 4,
) -> dict:
    """STEP 20: 참여자마다 학습 클래스 + Unknown 개발용 2건 + Unknown 시험용 2건. 시험용 종류는 기준을 정할 때 쓰지 않는다."""
    from concurrent.futures import ProcessPoolExecutor

    root = root or DATASETS_ROOT
    out_dir = root / "local" / version
    if out_dir.exists() and any(out_dir.iterdir()):
        raise ManifestError(f"dataset version already exists: {version} (새 버전을 발급하세요)")
    jobs = [(version, seed, p, recordings_per_class, root, duration_range) for p in range(participants)]
    if workers > 1:
        with ProcessPoolExecutor(workers) as ex:
            parts = list(ex.map(_participant_recordings, jobs))
    else:
        parts = [_participant_recordings(j) for j in jobs]
    m = build_manifest(
        version,
        [s for part in parts for s in part],
        [
            {
                "source": "SYNTHETIC",
                "description": f"수학적 골격 운동 생성기 v1.1.0(seed {seed}) — 실제 사람 아님",
                "license": "SYNTHETIC_GENERATED",
            }
        ],
        {
            "name": "synthetic",
            "version": "1.1.0",
            "seed": seed,
            "participants": participants,
            "recordingsPerClass": recordings_per_class,
            "unknownValidationSubtypes": list(synthetic.UNKNOWN_SUBTYPES),
            "unknownTestSubtypes": list(synthetic.UNKNOWN_TEST_SUBTYPES),
        },
    )
    write_manifest(m, root)
    return m


def manifest_path(version: str, root: Path | None = None) -> Path:
    root = root or DATASETS_ROOT
    return root / "manifests" / f"{version}.json"


def write_manifest(m: dict, root: Path | None = None) -> Path:
    root = root or DATASETS_ROOT
    p = manifest_path(m["datasetVersion"], root)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(m, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return p


def load_manifest(version: str, root: Path | None = None, verify_files: bool = True) -> dict:
    root = root or DATASETS_ROOT
    m = json.loads(manifest_path(version, root).read_text(encoding="utf-8"))
    errs = verify_manifest(m, root, verify_files, allow_recompressed=True)
    if errs:
        raise ManifestError("; ".join(errs[:10]))
    return m


def verify_manifest(
    m: dict, root: Path | None = None, verify_files: bool = True, allow_recompressed: bool = False
) -> list[str]:
    root = root or DATASETS_ROOT
    import hashlib

    errs: list[str] = []
    for k in (
        "datasetVersion",
        "schemaVersion",
        "featureVersion",
        "classMappingHash",
        "contentChecksum",
        "samples",
        "checksum",
    ):
        if k not in m:
            errs.append(f"missing:{k}")
    if errs:
        return errs
    if m["schemaVersion"] != SCHEMA_VERSION:
        errs.append("schemaVersion")
    if m["classMappingHash"] != CLASS_MAPPING_HASH:
        errs.append("classMappingHash")
    if content_checksum(m["samples"]) != m["contentChecksum"]:
        errs.append("contentChecksum (같은 버전의 샘플 목록이 바뀜)")
    body = {k: v for k, v in m.items() if k not in ("checksum", "createdAt")}
    if sha256_text(canonical_json(body)) != m["checksum"]:
        errs.append("checksum")
    ids = [s["sampleId"] for s in m["samples"]]
    if len(ids) != len(set(ids)):
        errs.append("duplicate sampleId")
    sums = [s["artifactChecksum"] for s in m["samples"]]
    if len(sums) != len(set(sums)):
        errs.append("duplicate artifactChecksum (같은 원본이 두 번 포함됨)")
    for s in m["samples"]:
        if s["role"] == "TRAINING" and s["label"] not in CLASS_CODES:
            errs.append(f"label:{s['sampleId']}")
        if verify_files:
            p = root / s["file"]
            if not p.is_file():
                errs.append(f"missing file:{s['file']}")
            elif hashlib.sha256(p.read_bytes()).hexdigest() != s["fileSha256"] and not (
                allow_recompressed and _same_content(p, s)
            ):
                errs.append(f"file checksum:{s['file']}")
    return errs


def _same_content(path: Path, s: dict) -> bool:
    """gzip 결과는 zlib 구현에 따라 PC마다 다르다. 압축을 푼 좌표의 체크섬을 다시 계산해 같으면 같은 데이터로 본다."""
    try:
        rec = read_recording(path)
        return sample_entry(rec, s["file"], s["fileSha256"], s["role"]) == s and (
            frames_checksum(rec["frames"], rec.get("frameSegments")) == s["artifactChecksum"]
        )
    except (OSError, ValueError, KeyError, EOFError):
        return False


def load_sample(m: dict, s: dict, root: Path | None = None) -> dict:
    root = root or DATASETS_ROOT
    rec = read_recording(root / s["file"])
    if rec["artifactChecksum"] != s["artifactChecksum"]:
        raise ManifestError(f"artifact checksum mismatch: {s['sampleId']}")
    return rec
