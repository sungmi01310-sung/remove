"""실제 사람 음성(FLEURS)으로 Whisper를 평가한다.

  python -m evaluation.speech.run --split dev --limit 80 --model whisper-small --config beam1
  python -m evaluation.speech.run --split test --model whisper-small --config default          # 설정을 정한 뒤 한 번
  python -m evaluation.speech.run --split dev --limit 30 --model whisper-small --latency       # 다른 작업이 없을 때만

- 설정 선택은 dev에서만 한다. test는 고른 설정과 비교용 기본 설정으로 한 번 실행한다.
- 전사문은 공개 데이터의 문장이므로 저장한다(실제 상담 음성 결과라면 저장하지 않아야 한다).
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from dataclasses import replace

from app.speech import evaluation as ev
from app.speech.model_registry import load_manifest
from app.speech.pipeline import DecodingConfig, SttRuntime, transcribe_bytes
from app.speech.terminology import DOMAIN_TERMS
from evaluation.common.datasets import dataset_ref
from evaluation.common.env import AI_ROOT
from evaluation.common.result import EvalResult, tree_hash
from evaluation.common.stats import PeakRss, group_bootstrap_ci, latency_summary
from evaluation.speech.fleurs import DATASET, load

BASE = DecodingConfig()
CONFIGS: dict[str, tuple[DecodingConfig, str]] = {
    "default": (BASE, "int8"),
    "beam1": (replace(BASE, beam_size=1), "int8"),
    "novad": (replace(BASE, vad_filter=False), "int8"),
    "prompt": (replace(BASE, domain_prompt=True), "int8"),
    "auto-language": (replace(BASE, language="auto"), "int8"),
    "no-word-timestamps": (replace(BASE, word_timestamps=False), "int8"),
    "greedy-only": (replace(BASE, temperature=(0.0,)), "int8"),
    "float32": (BASE, "float32"),
}
NUM_RE = ev.re.compile(r"\d+")
LATIN_RE = ev.re.compile(r"[A-Za-z]")
# "해안 ", "권고안 "의 "안"은 부정이 아니고, "안 된다"를 "안된다"로 붙여 써도 부정이 남은 것이다(test 전사를 읽고 찾은 채점 오류).
NEG_RE = ev.re.compile(
    r"않|없|못|아니|아닌|아닙|(?<![가-힣])안(?=\s|되|된|돼|됩|될|하|한|해|할|합|가|갔|나|났|보|봤|오|왔|먹|맞)"
)
LAT_RE = ev.re.compile(r"왼쪽|오른쪽|양쪽|좌측|우측")


def score(rows: list[dict]) -> dict:
    pairs = [(r["reference"], r["hypothesis"]) for r in rows]
    agg = lambda f, g, ps=pairs: ev.aggregate([f(g(a), g(b)) for a, b in ps])  # noqa: E731
    # FLEURS 정답에는 읽지 않은 영문 병기("크레젤maciej krezel")가 섞여 있어 맞게 받아써도 누락으로 세어진다(dev에서 확인)
    hangul = [(a, b) for a, b in pairs if not LATIN_RE.search(a)]
    return {
        "cerNormalized": agg(ev.char_counts, ev.normalized),
        "cerNoSpace": agg(ev.char_counts, ev.no_space),
        "cerNumeralNormalized": agg(ev.char_counts, lambda t: ev.numeral_normalized(t).replace(" ", "")),
        "wer": agg(ev.word_counts, ev.normalized),
        "withoutLatinInReference": {
            "utterances": len(hangul),
            "cerNoSpace": agg(ev.char_counts, ev.no_space, hangul),
            "wer": agg(ev.word_counts, ev.normalized, hangul),
        },
    }


def critical(rows: list[dict]) -> dict:
    """정답에 있는 부정·숫자·좌우 표현이 전사에 남았는지(문자열 대조). 정답 문장에 규칙을 적용해 개수를 센다."""
    out = Counter()
    for r in rows:
        ref, hyp = ev.normalized(r["reference"]), ev.normalized(r["hypothesis"])
        if NEG_RE.search(ref + " "):
            out["negationSentences"] += 1
            out["negationLost"] += not NEG_RE.search(hyp + " ")
        elif NEG_RE.search(hyp + " "):
            out["negationInserted"] += 1
        for rx, name in ((NUM_RE, "digits"), (LAT_RE, "laterality")):
            a, b = Counter(rx.findall(ref)), Counter(rx.findall(hyp))
            out[f"{name}Expected"] += sum(a.values())
            out[f"{name}Missing"] += sum((a - b).values())
            out[f"{name}Inserted"] += sum((b - a).values())
        out["domainTermInserted"] += len(ev.term_insertions(r["reference"], r["hypothesis"], DOMAIN_TERMS))
    return dict(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", choices=("dev", "test"), required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--config", default="default", choices=CONFIGS)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--latency", action="store_true", help="지연시간을 결과에 넣는다(PC에서 다른 작업이 없을 때만)")
    a = ap.parse_args()
    ref = dataset_ref(*DATASET, split=a.split if a.limit is None else f"{a.split}:first{a.limit}")
    items = load(a.split, a.limit)
    cfg, compute = CONFIGS[a.config]
    models = AI_ROOT / "models" / "stt"
    rt = SttRuntime(models_dir=models, model_id=a.model, cpu_threads=a.threads, compute_type=compute)
    rows, load_ms = [], None
    with PeakRss() as mem:
        for u in items:
            r = transcribe_bytes(u.path.read_bytes(), rt, cfg)
            if r["timings"]["modelColdStart"]:
                load_ms = r["timings"]["modelLoadMs"]
            rows.append(
                {
                    "sampleId": u.sample_id,
                    "sentenceId": u.sentence_id,
                    "gender": u.gender,
                    "reference": u.reference,
                    "hypothesis": r["transcriptionText"],
                    "qualityStatus": r["qualityStatus"],
                    "audioMs": r["audioDurationMs"],
                    "processingMs": r["processingTimeMs"],
                }
            )
            if len(rows) % 40 == 0:
                print(a.model, a.config, a.split, len(rows), "/", len(items), flush=True)
    counts = [ev.char_counts(ev.no_space(r["reference"]), ev.no_space(r["hypothesis"])) for r in rows]
    micro = lambda idx: sum(counts[i].errors for i in idx) / sum(counts[i].reference_length for i in idx)  # noqa: E731
    metrics = {
        **score(rows),
        "cerNoSpaceCi": group_bootstrap_ci([r["sentenceId"] for r in rows], micro),
        "byGender": {
            g: score([r for r in rows if r["gender"] == g])["cerNoSpace"]["microRate"]
            for g in sorted({r["gender"] for r in rows})
        },
        "critical": critical(rows),
        "emptyOutputs": sum(not r["hypothesis"].strip() for r in rows),
        "sentencesWithCerOver50": sum((c.rate or 0) > 0.5 for c in counts),
    }
    audio = sum(r["audioMs"] for r in rows)
    lat = None
    if a.latency:
        warm = [r["processingMs"] for r in rows[1:]]
        lat = latency_summary(warm) | {
            "modelLoadMs": load_ms,
            "rtf": round(sum(warm) / sum(r["audioMs"] for r in rows[1:]), 4),
        }
    res = EvalResult(
        engine="speech",
        name=f"fleurs-{a.split}-{a.model}-{a.config}" + ("-latency" if a.latency else ""),
        dataset=ref,
        config={"decoding": cfg.as_record(a.model, load_manifest()[a.model].model_revision), "computeType": compute}
        | {"cpuThreads": a.threads, "limit": a.limit},
        metrics=metrics,
        sample_count=len(rows),
        model_version=a.model,
        model_hash=tree_hash(models / a.model),
        seed=cfg.random_seed,
        latency=lat,
        memory=mem.to_json(),
        limitations=[
            "일반 문장을 읽은 음성이다. 재활 상담, 대화체, 말 겹침, 원거리 마이크 성능이 아니다.",
            "같은 문장을 여러 사람이 읽은 발화가 있어 신뢰구간은 문장 단위로 재표집했다.",
            "화자 수는 배포 자료에서 확인하지 못했다.",
        ]
        + ([] if a.latency else ["다른 작업과 함께 실행했으므로 처리 시간을 기록하지 않았다."]),
        extra={"audioMinutes": round(audio / 60000, 2)},
    )
    p = res.write()
    (p.parent / "transcripts").mkdir(exist_ok=True)
    (p.parent / "transcripts" / f"{p.stem}.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8", newline="\n"
    )
    print(p.name, "CER(no space)", metrics["cerNoSpace"]["microRate"], "WER", metrics["wer"]["microRate"], lat)


if __name__ == "__main__":
    main()
