"""참여자 단위 Train / Validation / Test 분리 + Data Leakage 자동 검사.

순서: Manifest → (여기) 참여자 단위 Split → Split별 Sequence 생성 → Train에만 Augmentation → Train으로 Normalizer fit.
- 프레임·Window 단위 무작위 분리를 하지 않는다. 같은 참여자·Recording·원본(parent)의 파생 데이터는 한 Split에만 있다.
- 참여자 수가 부족하면(< 3) 참여자 독립 평가가 불가능하다 — allow_recording_level=True일 때만 Recording 단위로 나누고
  participantIndependent=false로 기록한다(새로운 사람에 대한 일반화 주장 금지).
- Unknown 평가용 미지원 동작은 Test 참여자의 것만 쓴다(학습·검증에 쓰지 않음).
- STEP 20(syn-v0.2.0~): Unknown 판정 기준을 정할 개발용 미지원 동작을 Validation 참여자에게서 따로 뽑는다.
  개발용과 시험용은 참여자뿐 아니라 동작 종류도 겹치지 않는다(check_leakage가 확인).
"""

from __future__ import annotations

from collections import Counter

import numpy as np

from app.ml.exercise_classification.constants import CLASS_CODES, canonical_json, sha256_text


class SplitError(ValueError):
    pass


class LeakageError(ValueError):
    pass


def participant_split(
    manifest: dict,
    seed: int,
    ratios: tuple[float, float, float] = (0.7, 0.15, 0.15),
    max_tries: int = 200,
    allow_recording_level: bool = False,
) -> dict:
    train_samples = [s for s in manifest["samples"] if s["role"] == "TRAINING"]
    participants = sorted({s["participantId"] for s in train_samples})
    rng = np.random.default_rng(seed)
    if len(participants) < 3:
        if not allow_recording_level:
            raise SplitError(f"participant-independent split impossible: {len(participants)} participant(s)")
        return _recording_level(manifest, seed, ratios)
    by_p: dict[str, set[str]] = {}
    for s in train_samples:
        by_p.setdefault(s["participantId"], set()).add(s["label"])
    n = len(participants)
    n_val = max(1, round(ratios[1] * n))
    n_test = max(1, round(ratios[2] * n))
    n_train = n - n_val - n_test
    if n_train < 1:
        raise SplitError("not enough participants for train")
    for _ in range(max_tries):
        order = list(rng.permutation(participants))
        groups = {
            "train": order[:n_train],
            "validation": order[n_train : n_train + n_val],
            "test": order[n_train + n_val :],
        }
        cover = {k: set().union(*(by_p[p] for p in v)) for k, v in groups.items()}
        if cover["train"] >= set(CLASS_CODES):
            break
    else:
        raise SplitError("could not find a split with all classes in train")
    return _finish(manifest, groups, seed, ratios, "PARTICIPANT_GROUP_SHUFFLE", True)


def _recording_level(manifest: dict, seed: int, ratios: tuple[float, float, float]) -> dict:
    rng = np.random.default_rng(seed)
    recs = sorted({s["parentSampleId"] for s in manifest["samples"] if s["role"] == "TRAINING"})
    order = list(rng.permutation(recs))
    n = len(order)
    a, b = round(ratios[0] * n), round((ratios[0] + ratios[1]) * n)
    groups = {"train": order[:a], "validation": order[a:b], "test": order[b:]}
    return _finish(manifest, groups, seed, ratios, "RECORDING_LEVEL_ONLY", False, key="parentSampleId")


def _finish(
    manifest: dict,
    groups: dict[str, list[str]],
    seed: int,
    ratios: tuple,
    strategy: str,
    participant_independent: bool,
    key: str = "participantId",
) -> dict:
    lookup = {g: set(v) for g, v in groups.items()}
    rec: dict[str, list[str]] = {"train": [], "validation": [], "test": []}
    unknown: list[str] = []
    gen = manifest.get("generator") or {}
    dev_subtypes, test_subtypes = gen.get("unknownValidationSubtypes"), gen.get("unknownTestSubtypes")
    unknown_dev: list[str] = []
    for s in sorted(manifest["samples"], key=lambda x: x["sampleId"]):
        g = next((k for k, v in lookup.items() if s[key] in v), None)
        if g is None:
            continue
        if s["role"] == "UNKNOWN_EVAL":
            if g == "test" and (test_subtypes is None or s["subtype"] in test_subtypes):
                unknown.append(s["sampleId"])
            elif g == "validation" and dev_subtypes and s["subtype"] in dev_subtypes:
                unknown_dev.append(s["sampleId"])
            continue
        rec[g].append(s["sampleId"])
    by_id = {s["sampleId"]: s for s in manifest["samples"]}
    body = {
        "datasetVersion": manifest["datasetVersion"],
        "datasetContentChecksum": manifest["contentChecksum"],
        "strategy": strategy,
        "participantIndependent": participant_independent,
        "seed": seed,
        "ratios": list(ratios),
        "groups": {k: sorted(v) for k, v in groups.items()},
        "samples": {k: sorted(v) for k, v in rec.items()},
        "unknownEvalSamples": sorted(unknown),
        "counts": {
            k: {
                "participants": len({by_id[i]["participantId"] for i in v}),
                "recordings": len(v),
                "classes": dict(Counter(by_id[i]["label"] for i in v)),
                "captureViews": dict(Counter(by_id[i]["captureView"] for i in v)),
            }
            for k, v in rec.items()
        },
    }
    if dev_subtypes:
        body["unknownValidationSamples"] = sorted(unknown_dev)
    return {**body, "splitManifestHash": sha256_text(canonical_json(body))}


def check_leakage(manifest: dict, split: dict) -> dict:
    """그룹 충돌이 있으면 LeakageError(학습 시작 전 중단)."""
    by_id = {s["sampleId"]: s for s in manifest["samples"]}
    body = {k: v for k, v in split.items() if k != "splitManifestHash"}
    if sha256_text(canonical_json(body)) != split["splitManifestHash"]:
        raise LeakageError("split manifest hash mismatch")
    if split["datasetContentChecksum"] != manifest["contentChecksum"]:
        raise LeakageError("split was made for a different dataset content")
    sets = {k: [by_id[i] for i in v] for k, v in split["samples"].items()}
    sets["test_unknown"] = [by_id[i] for i in split["unknownEvalSamples"]]
    report: dict[str, int] = {}
    pairs = (("train", "validation"), ("train", "test"), ("validation", "test"))
    fields = [
        ("participantId", "Participant"),
        ("recordingId", "Recording"),
        ("parentSampleId", "ParentSample"),
        ("artifactChecksum", "SourceChecksum"),
    ]
    for a, b in pairs:
        for f, name in fields:
            if f == "participantId" and not split["participantIndependent"]:
                continue
            inter = {s[f] for s in sets[a]} & {s[f] for s in sets[b]}
            report[f"{a}/{b} {name} intersection"] = len(inter)
            if inter:
                raise LeakageError(f"{a}/{b} share {name}: {sorted(inter)[:3]}")
    # Unknown 평가 샘플은 Train·Validation 참여자의 것이 아니어야 함
    if split["participantIndependent"]:
        inter = {s["participantId"] for s in sets["test_unknown"]} & {
            s["participantId"] for s in sets["train"] + sets["validation"]
        }
        report["unknownEval/train+validation Participant intersection"] = len(inter)
        if inter:
            raise LeakageError("unknown-eval samples from train/validation participants")
    if "unknownValidationSamples" in split:
        dev = [by_id[i] for i in split["unknownValidationSamples"]]
        for f, name in (("participantId", "Participant"), ("subtype", "Subtype"), ("artifactChecksum", "Checksum")):
            inter = {s[f] for s in dev} & {s[f] for s in sets["test_unknown"]}
            report[f"unknownValidation/unknownTest {name} intersection"] = len(inter)
            if inter:
                raise LeakageError(f"unknown validation/test share {name}: {sorted(inter)[:3]}")
        inter = {s["participantId"] for s in dev} & {s["participantId"] for s in sets["train"]}
        report["unknownValidation/train Participant intersection"] = len(inter)
        if inter:
            raise LeakageError("unknown-validation samples from train participants")
    all_ids = [i for v in split["samples"].values() for i in v]
    if len(all_ids) != len(set(all_ids)):
        raise LeakageError("sample assigned to multiple splits")
    return report


def near_duplicate_check(
    summary: dict[str, np.ndarray], split: dict, threshold: float = 1e-3
) -> list[tuple[str, str, float]]:
    """Recording 요약 Feature 벡터 사이의 거리가 매우 작은 Split 간 쌍(가까운 중복 후보)."""
    groups = split["samples"]
    found: list[tuple[str, str, float]] = []
    for a, b in (("train", "validation"), ("train", "test"), ("validation", "test")):
        A = [(i, summary[i]) for i in groups[a] if i in summary]
        B = [(i, summary[i]) for i in groups[b] if i in summary]
        if not A or not B:
            continue
        xa = np.stack([v for _, v in A])
        xb = np.stack([v for _, v in B])
        scale = np.maximum(np.abs(np.concatenate([xa, xb])).max(axis=0), 1e-9)
        d = np.sqrt((((xa[:, None, :] - xb[None, :, :]) / scale) ** 2).mean(axis=2))
        for i, j in zip(*np.nonzero(d < threshold), strict=True):
            found.append((A[i][0], B[j][0], float(d[i, j])))
    return found
