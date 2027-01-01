"""FLEURS 한국어(google/fleurs ko_kr, CC BY 4.0) 로더. 실제 사람이 일반 문장을 읽은 음성이며 상담 음성이 아니다.

음성 파일은 Git에 넣지 않는다(datasets/local). 정답은 배포 TSV의 정규화 전사이고 모델 출력으로 만들지 않았다.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from evaluation.common.env import AI_ROOT

ROOT = AI_ROOT / "datasets" / "local" / "fleurs-ko"
DATASET = ("fleurs-ko", "70bb2e84b976")


@dataclass(frozen=True)
class Utterance:
    sample_id: str
    sentence_id: str
    gender: str
    reference: str
    path: Path


def load(split: str, limit: int | None = None) -> list[Utterance]:
    """limit가 있으면 문장 ID 해시 순서로 고른 고정 부분집합(결과를 보고 고르지 않는다). 문장마다 한 발화만 쓴다."""
    rows = [x.split("\t") for x in (ROOT / f"{split}.tsv").read_text(encoding="utf-8").splitlines()]
    out = [Utterance(r[1], r[0], r[6], r[3], ROOT / "wav" / split / r[1]) for r in rows]
    if limit is None:
        return out
    first: dict[str, Utterance] = {}
    for u in sorted(out, key=lambda u: u.sample_id):
        first.setdefault(u.sentence_id, u)
    return sorted(first.values(), key=lambda u: hashlib.sha256(u.sentence_id.encode()).hexdigest())[:limit]
