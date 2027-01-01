"""로컬 임베딩·리랭커 모델 레지스트리(허용 목록 + SHA-256 검증).

- 모델은 scripts/setup-rag-models.mjs가 고정 revision으로 내려받는다. 실행 중에는 외부 저장소에 접속하지 않는다.
- 파일이 없거나 체크섬이 다르면 실행을 거부한다(다른 모델·외부 API로 대체하지 않음).
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from app.rag.errors import RagModelUnavailable

MANIFEST_PATH = Path(__file__).with_name("model_manifest.json")


@dataclass(frozen=True)
class RagModelSpec:
    model_id: str
    upstream_id: str
    revision: str
    kind: Literal["EMBEDDING", "RERANKER"]
    license: str
    max_sequence_length: int
    dimension: int | None
    pooling: str | None
    query_prefix: str
    passage_prefix: str
    files: dict[str, dict[str, Any]]

    @property
    def model_key(self) -> str:
        """저장된 벡터가 어떤 모델·revision에서 나왔는지 구분하는 키."""
        return f"{self.model_id}@{self.revision[:12]}"


@lru_cache(maxsize=1)
def load_manifest() -> dict[str, RagModelSpec]:
    raw = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    models = raw["models"]
    items = models.items() if isinstance(models, dict) else ((m["modelId"], m) for m in models)
    return {
        mid: RagModelSpec(
            model_id=mid,
            upstream_id=m["upstreamModelId"],
            revision=m["revision"],
            kind=m["kind"],
            license=m["license"],
            max_sequence_length=m["maxSequenceLength"],
            dimension=m.get("embeddingDimension"),
            pooling=m.get("pooling"),
            query_prefix=m.get("queryPrefix") or "",
            passage_prefix=m.get("passagePrefix") or "",
            files=m["files"] if isinstance(m["files"], dict) else {f["path"]: f for f in m["files"]},
        )
        for mid, m in items
    }


def resolve(model_id: str, kind: str) -> RagModelSpec:
    spec = load_manifest().get(model_id)
    if spec is None or spec.kind != kind:
        raise RagModelUnavailable("RAG_MODEL_NOT_ALLOWED")
    return spec


def model_dir(root: Path, spec: RagModelSpec) -> Path:
    return root / spec.model_id / spec.revision


def installed(root: Path, spec: RagModelSpec) -> bool:
    """파일 존재·크기만 확인(가벼운 상태 점검용). 체크섬은 로드 직전에 verify_files로 확인한다."""
    d = model_dir(root, spec)
    return all((d / name).is_file() and (d / name).stat().st_size == f["size"] for name, f in spec.files.items())


def weight_bytes(root: Path, spec: RagModelSpec) -> int:
    """가장 큰 파일(가중치) 크기. 로드 전에 필요한 메모리를 어림할 때 쓴다."""
    d = model_dir(root, spec)
    return max((int(f["size"]) for name, f in spec.files.items() if (d / name).is_file()), default=0)


def verify_files(root: Path, spec: RagModelSpec) -> Path:
    d = model_dir(root, spec)
    if not installed(root, spec):
        raise RagModelUnavailable("RAG_MODEL_NOT_INSTALLED")
    for name, f in spec.files.items():
        h = hashlib.sha256()
        with (d / name).open("rb") as fh:
            for block in iter(lambda: fh.read(1 << 20), b""):
                h.update(block)
        if h.hexdigest() != f["sha256"]:
            raise RagModelUnavailable("RAG_MODEL_CHECKSUM_MISMATCH")
    return d
