"""분류 모델 최종 평가. Validation 결과로 모델·Unknown 방법을 고른 뒤 Test를 한 번만 쓴다.

python -m evaluation.classification.final select   # Validation 결과만 읽어 selected.json 작성(규칙은 step20.yaml에 미리 고정)
python -m evaluation.classification.final test     # selected.json이 커밋된 뒤 실행. 이미 결과가 있으면 거부
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

from app.ml.exercise_classification.constants import CLASS_CODES, CLASS_INDEX
from app.ml.exercise_classification.decision import DecisionThresholds, aggregate, softmax, window_decision
from app.ml.exercise_classification.normalization import Normalizer
from app.ml.exercise_classification.package import verify_package
from evaluation.classification import data as D
from evaluation.classification import unknown as U
from evaluation.classification.train import embed, run_dir
from evaluation.common.datasets import dataset_ref
from evaluation.common.env import AI_ROOT
from evaluation.common.result import RESULTS, EvalResult, file_hash, load_results
from evaluation.common.stats import group_bootstrap_ci
from training.exercise_classification.data import manifest as M
from training.exercise_classification.data.augmentation import augment_recording
from training.exercise_classification.data.build import SplitWindows, recording_windows, summary_features, window_label
from training.exercise_classification.train import metrics as MT

SELECTED = AI_ROOT / "evaluation" / "classification" / "selected.json"
OLD = AI_ROOT / "models" / "exercise_classification" / "exercise-classifier-syn-v0.1.0"
OTHER = CLASS_INDEX["OTHER_MOTION"]
STRESS = {
    "noise4px": {"coordinateNoise": {"enabled": True, "probability": 1.0, "stdPx": 4.0}},
    "noise8px": {"coordinateNoise": {"enabled": True, "probability": 1.0, "stdPx": 8.0}},
    "dropout8frames": {"frameDropout": {"enabled": True, "probability": 1.0, "maxConsecutive": 8}},
    "rotation15deg": {"rotation": {"enabled": True, "probability": 1.0, "maxDegrees": 15}},
}


def select() -> None:
    cfg = D.load_config()
    runs: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in load_results(RESULTS / "classification"):
        if r["name"].startswith("dev-"):
            runs[(r["config"]["arch"], r["config"]["features"])].append(r)
    table = []
    for (arch, feat), rs in sorted(runs.items()):
        by_seed = {r["seed"]: r for r in rs}
        if sorted(by_seed) != cfg["seeds"]:
            raise SystemExit(f"seed가 모자란다: {arch} {feat} {sorted(by_seed)}")
        f1 = [by_seed[s]["metrics"]["macroF1"] for s in cfg["seeds"]]
        au = {
            m: float(np.mean([r["metrics"]["unknownDetection"][m]["auroc"] for r in by_seed.values()]))
            for m in U.METHODS
        }
        table.append(
            {
                "arch": arch,
                "features": feat,
                "macroF1Mean": round(float(np.mean(f1)), 6),
                "macroF1Std": round(float(np.std(f1, ddof=1)), 6),
                "macroF1BySeed": f1,
                "parameterCount": rs[0]["metrics"]["parameterCount"],
                "unknownAuroc": {k: round(v, 6) for k, v in au.items()},
            }
        )
    table.sort(key=lambda t: -t["macroF1Mean"])
    near = [t for t in table if t["macroF1Mean"] >= table[0]["macroF1Mean"] - cfg["selection"]["tieMargin"]]
    pick = min(near, key=lambda t: t["parameterCount"])
    best_arch = {a: next(t["features"] for t in table if t["arch"] == a) for a in sorted({t["arch"] for t in table})}
    out = {
        "rule": "Validation Macro F1 seed 평균 1등, 0.01 안이면 파라미터가 적은 쪽. 배포 가중치는 seed 42.",
        "arch": pick["arch"],
        "features": pick["features"],
        "seed": cfg["selection"]["deploySeed"],
        "unknownMethod": max(pick["unknownAuroc"], key=pick["unknownAuroc"].get),
        "bestFeaturesByArch": best_arch,
        "candidates": table,
    }
    SELECTED.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    for t in table:
        print(
            t["arch"],
            t["features"],
            t["macroF1Mean"],
            t["macroF1Std"],
            t["parameterCount"],
            max(t["unknownAuroc"].values()),
        )
    print("→", {k: v for k, v in out.items() if k != "candidates"})


def load_run(arch: str, feat: str, seed: int):  # type: ignore[no-untyped-def]
    import torch

    from app.ml.exercise_classification.models import build_model

    d = run_dir(arch, feat, seed)
    model = build_model(json.loads((d / "model-config.json").read_text(encoding="utf-8")))
    model.load_state_dict(torch.load(d / "best.pt", map_location="cpu", weights_only=True))
    return (
        model.eval(),
        Normalizer.from_json(json.loads((d / "normalizer.json").read_text(encoding="utf-8"))),
        d / "best.pt",
    )


def forward(model, x: np.ndarray) -> np.ndarray:  # type: ignore[no-untyped-def]
    from training.exercise_classification.train.trainer import predict_logits

    return predict_logits(model, x, "cpu")


def balanced_accuracy(y: np.ndarray, pred: np.ndarray) -> float:
    return float(np.mean([(pred[y == c] == c).mean() for c in np.unique(y)]))


def report(p: np.ndarray, sw: SplitWindows) -> dict:
    y, pred = sw.labels, p.argmax(1)
    rep = MT.classification_report(y, pred)
    who = [m["participantId"] for m in sw.meta]
    f1 = lambda ix: MT.classification_report(y[ix], pred[ix])["macroF1"]  # noqa: E731
    ece, diagram = MT.ece(p, y)
    rec = MT.recording_level(p, y, sw.meta)
    return {
        "macroF1": rep["macroF1"],
        "macroF1Ci": group_bootstrap_ci(who, f1, n_boot=500),
        "accuracy": rep["accuracy"],
        "balancedAccuracy": round(balanced_accuracy(y, pred), 6),
        "perClass": rep["perClass"],
        "confusionMatrix": rep["confusionMatrix"],
        "ece": ece,
        "nll": round(MT.nll(p, y), 6),
        "brier": round(MT.brier(p, y), 6),
        "reliability": diagram,
        "recordingMacroF1": rec["macroF1"],
        "recordingAccuracy": rec["accuracy"],
        "byView": MT.group_level(p, y, sw.meta, "captureView")["groups"],
        "byPosture": MT.group_level(p, y, sw.meta, "posture")["groups"],
        "byParticipant": {k: v for k, v in MT.group_level(p, y, sw.meta, "participantId").items() if k != "groups"},
    }


def acceptance(known: np.ndarray, y: np.ndarray, unk: np.ndarray, th: DecisionThresholds, fk=None, fu=None) -> dict:  # type: ignore[no-untyped-def]
    """서비스 Window 판정(점수 기준 + 선택적으로 Unknown 판정)으로 아는 동작 거절률과 모르는 동작 오수용률을 센다."""
    ok = np.array([window_decision(p, th) == "CLASSIFIED" for p in known])
    uk = np.array([window_decision(p, th) == "CLASSIFIED" for p in unk])
    if fk is not None:
        ok, uk = ok & ~fk, uk & ~fu
    pu = unk.argmax(1)
    return {
        "knownRejectionRate": round(float(1 - ok.mean()), 6),
        "knownCoverage": round(float(ok.mean()), 6),
        "acceptedAccuracy": round(float((known.argmax(1)[ok] == y[ok]).mean()), 6) if ok.any() else None,
        "unknownAcceptedAsExerciseRate": round(float((uk & (pu != OTHER)).mean()), 6),
        "unknownAcceptedAsOtherMotionRate": round(float((uk & (pu == OTHER)).mean()), 6),
    }


def session_acceptance(p: np.ndarray, sw: SplitWindows, th: DecisionThresholds, flag: np.ndarray | None) -> dict:
    """서비스와 같은 녹화 단위 판정. 모르는 동작이 운동 종류로 제안되면 오수용이다."""
    groups: dict[str, list[int]] = defaultdict(list)
    for i, m in enumerate(sw.meta):
        groups[m["recordingId"]].append(i)
    dec = [(aggregate(p[ix], th, None if flag is None else flag[ix]), int(sw.labels[ix[0]])) for ix in groups.values()]
    named = [(d.predicted, y) for d, y in dec if d.status == "CLASSIFIED"]
    out = {"recordings": len(dec), "classifiedRate": len(named) / len(dec)}
    out["classifiedAsExerciseRate"] = sum(c != "OTHER_MOTION" for c, _ in named) / len(dec)
    if sw.labels[0] >= 0:
        out["classifiedAccuracy"] = float(np.mean([c == CLASS_CODES[y] for c, y in named])) if named else None
    return out


def stressed(cfg: dict, name: str) -> SplitWindows:
    """Test 녹화의 좌표를 바꾼 뒤 Feature부터 다시 계산(학습에는 쓰지 않는다)."""
    version = cfg["dataset"]["version"]
    m, split = M.load_manifest(version), D.load_split(version)
    by_id = {s["sampleId"]: s for s in m["samples"]}
    rng = np.random.default_rng(99)
    blocks, valid, labels, meta = defaultdict(list), defaultdict(list), [], []
    for sid in split["samples"]["test"]:
        rec = augment_recording(M.load_sample(m, by_id[sid]), STRESS[name], rng, 1)
        wb = recording_windows(rec, cfg["sequence"])
        for i in range(wb.count):
            lab = window_label(rec, wb.start_ms[i], wb.end_ms[i])
            if not wb.accepted[i] or lab not in CLASS_INDEX:
                continue
            for k, arr in wb.blocks.items():
                blocks[k].append(arr[i])
                valid[k].append(wb.valid[k][i])
            labels.append(CLASS_INDEX[lab])
            meta.append(
                {
                    "participantId": rec["pseudonymousParticipantId"],
                    "windowStartMs": wb.start_ms[i],
                    "windowEndMs": wb.end_ms[i],
                }
            )
    sw = SplitWindows(name)
    sw.blocks, sw.valid = ({k: np.stack(v) for k, v in d.items()} for d in (blocks, valid))
    sw.labels, sw.meta = np.asarray(labels, dtype=np.int64), meta
    return sw


def by_length(p: np.ndarray, sw: SplitWindows, th: DecisionThresholds) -> dict:
    """녹화 앞쪽 Window 1·2·3개만 있을 때의 녹화 판정."""
    groups: dict[str, list[int]] = defaultdict(list)
    for i, m in enumerate(sw.meta):
        groups[m["recordingId"]].append(i)
    out = {}
    for n in (1, 2, 3, 99):
        dec = [(aggregate(p[ix[:n]], th), int(sw.labels[ix[0]])) for ix in groups.values()]
        acc = [d.predicted == CLASS_CODES[y] for d, y in dec if d.status == "CLASSIFIED"]
        out["all" if n == 99 else f"first{n}"] = {
            "recordings": len(dec),
            "classified": len(acc),
            "classifiedAccuracy": float(np.mean(acc)) if acc else None,
        }
    return out


def test(force: bool) -> None:
    sel = json.loads(SELECTED.read_text(encoding="utf-8"))
    done = [r for r in load_results(RESULTS / "classification") if r["name"].startswith("test-")]
    if done and not force:
        raise SystemExit("Test 결과가 이미 있다. 같은 Test를 다시 쓰지 않는다.")
    cfg = D.load_config()
    ds = dataset_ref("synthetic-motion", cfg["dataset"]["version"], "test")
    tr, va, te, uv, ut = (D.windows(cfg, p) for p in D.PARTS)
    limits = [
        "합성 데이터 결과다. 실제 사람의 운동을 맞히는 성능이 아니다.",
        "합성 생성기의 동작 정의가 Train과 같다(참여자·녹화만 다르다).",
    ]
    leak = D.leakage_report(cfg)

    def write(name: str, config: dict, metrics: dict, version: str, h: str | None, seed: int | None = None) -> None:
        res = EvalResult(
            "classification",
            f"test-{name}",
            ds,
            config,
            metrics,
            int(te.count),
            model_version=version,
            model_hash=h,
            seed=seed,
            limitations=limits,
            extra={"unknownTestWindows": int(ut.count), "leakage": leak},
        )
        res.write()
        print(
            f"{name:28s} F1 {metrics['macroF1']:.3f} {metrics['macroF1Ci']['ci95']} bal {metrics['balancedAccuracy']:.3f} ECE {metrics['ece']:.3f}",
            json.dumps(metrics.get("decision") or {}, ensure_ascii=False),
            flush=True,
        )

    # 1) Dummy·Random Forest
    from training.exercise_classification.train.baselines import fit_baseline, predict_baseline

    xs = [summary_features(s)[0] for s in (tr, va, te, ut)]
    for kind, name in (("DUMMY", "dummy"), ("RANDOM_FOREST", "random-forest")):
        b = fit_baseline(kind, xs[0], tr.labels, cfg["randomForest"] if kind != "DUMMY" else {}, 42)
        pv, pt, pu = (predict_baseline(b["model"], x)[0] for x in xs[1:])
        m = report(pt, te)
        if kind != "DUMMY":
            m["decision"] = acceptance(pt, te.labels, pu, MT.select_thresholds(pv, va.labels))
            m["unknownDetection"] = {"MAX_SCORE": U.detection(1 - pt.max(1), 1 - pu.max(1))}
        m["modelSizeBytes"] = b["modelSizeBytes"]
        write(name, {"kind": kind, **cfg["randomForest"]}, m, name, None, 42)

    # 2) 이전 배포 모델(기준선)
    import torch

    from app.ml.exercise_classification.models import build_model

    pkg = verify_package(OLD)
    old = build_model(pkg.model_config)
    old.load_state_dict(torch.load(OLD / "weights.pt", map_location="cpu", weights_only=True))
    xt, xu = (D.tensor(s, pkg.feature_schema["featureSet"], pkg.normalizer) for s in (te, ut))
    lt, lu = forward(old, xt), forward(old, xu)
    pt, pu = softmax(lt, pkg.temperature), softmax(lu, pkg.temperature)
    m = report(pt, te)
    m["decision"] = acceptance(pt, te.labels, pu, pkg.thresholds)
    m["unknownDetection"] = {"MAX_SCORE": U.detection(1 - pt.max(1), 1 - pu.max(1))}
    m["session"] = {
        k: session_acceptance(p, s, pkg.thresholds, None) for k, p, s in (("known", pt, te), ("unknown", pu, ut))
    }
    m["stress"] = {}
    stress = {k: stressed(cfg, k) for k in STRESS}
    for k, s in stress.items():
        m["stress"][k] = {
            "windows": int(s.count),
            "macroF1": MT.classification_report(
                s.labels, forward(old, D.tensor(s, pkg.feature_schema["featureSet"], pkg.normalizer)).argmax(1)
            )["macroF1"],
        }
    m["byLength"] = by_length(pt, te, pkg.thresholds)
    write("baseline-v0.1.0", {"package": pkg.model_id}, m, pkg.model_id, pkg.weights_checksum)

    # 3) 구조별 최선 Feature, seed 3개
    for arch, feat in sel["bestFeaturesByArch"].items():
        for seed in cfg["seeds"]:
            model, norm, w = load_run(arch, feat, seed)
            x = {k: D.tensor(s, feat, norm) for k, s in (("tr", tr), ("va", va), ("te", te), ("uv", uv), ("ut", ut))}
            lo = {k: forward(model, v) for k, v in x.items()}
            em = {k: embed(model, v) for k, v in x.items()}
            temp = MT.fit_temperature(lo["va"], va.labels)
            p = {k: softmax(v, temp) for k, v in lo.items()}
            th = MT.select_thresholds(p["va"], va.labels)
            m = report(p["te"], te)
            m["temperature"] = temp
            raw = softmax(lo["te"], 1.0)
            m["uncalibrated"] = {
                "ece": MT.ece(raw, te.labels)[0],
                "nll": MT.nll(raw, te.labels),
                "brier": MT.brier(raw, te.labels),
            }
            m["unknownDetection"], flags = {}, {}
            for meth in U.METHODS:
                par = U.fit(meth, em["tr"], tr.labels)
                s = {k: U.scores(par, lo[k], em[k], temp) for k in ("va", "te", "ut")}
                cut = U.threshold_at_known_rejection(s["va"], cfg["selection"]["knownRejectionRate"])
                m["unknownDetection"][meth] = {
                    **U.detection(s["te"], s["ut"]),
                    "knownRejection": float((s["te"] > cut).mean()),
                    "unknownAcceptance": float((s["ut"] <= cut).mean()),
                    "riskCoverage": U.risk_coverage(s["te"], p["te"].argmax(1) == te.labels),
                }
                flags[meth] = (s["te"] > cut, s["ut"] > cut)
            fk, fu = flags[sel["unknownMethod"]]
            m["decisionThresholdOnly"] = acceptance(p["te"], te.labels, p["ut"], th)
            m["decision"] = acceptance(p["te"], te.labels, p["ut"], th, fk, fu)
            m["session"] = {
                k: session_acceptance(p[a], s, th, f)
                for k, a, s, f in (("known", "te", te, fk), ("unknown", "ut", ut, fu))
            }
            m["sessionThresholdOnly"] = {
                k: session_acceptance(p[a], s, th, None) for k, a, s in (("known", "te", te), ("unknown", "ut", ut))
            }
            m["thresholds"] = th.to_json()
            m["stress"] = {
                k: {
                    "windows": int(s.count),
                    "macroF1": MT.classification_report(s.labels, forward(model, D.tensor(s, feat, norm)).argmax(1))[
                        "macroF1"
                    ],
                }
                for k, s in stress.items()
            }
            m["byLength"] = by_length(p["te"], te, th)
            chosen = (arch, feat, seed) == (sel["arch"], sel["features"], sel["seed"])
            write(
                f"{arch}-{feat}-s{seed}",
                {
                    "arch": arch,
                    "features": feat,
                    "seed": seed,
                    "selected": chosen,
                    "unknownMethod": sel["unknownMethod"],
                },
                m,
                f"{arch}-{feat}-s{seed}",
                file_hash(Path(w)),
                seed,
            )


if __name__ == "__main__":
    if sys.argv[1:] == ["select"]:
        select()
    elif sys.argv[1:2] == ["test"]:
        test("--force" in sys.argv)
    else:
        raise SystemExit(__doc__)
