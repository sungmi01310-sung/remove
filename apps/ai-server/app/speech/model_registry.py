"""Whisper 모델 레지스트리(STEP 11 레지스트리 개념 확장).

- 메타데이터·파일별 SHA-256은 model_manifest.json(= scripts/stt-models.manifest.json 사본,
  테스트로 동일성 확인)에 고정.
- 설치 위치: {models_dir}/{modelId}/{revision}/. 로드 전에 필요한 파일 전부의 크기·SHA-256을 확인한다
  (1회, 프로세스 캐시).
- 사전 학습 모델(PRETRAINED_MODEL)이며 이 프로젝트에서 학습하지 않았다.
  evaluationStatus는 평가 실행 여부, approvalStatus는 데모 승인.
"""

from __future__ import annotations

import hashlib
import json
import threading
from dataclasses import dataclass
from pathlib import Path

from app.speech.exceptions import SttModelUnavailable

MANIFEST_PATH = Path(__file__).with_name("model_manifest.json")
INFERENCE_RUNTIME = "faster-whisper/ctranslate2"
SUPPORTED_LANGUAGES = ("ko", "en")


@dataclass(frozen=True)
class SttModelSpec:
    model_id: str
    upstream_model_id: str
    model_revision: str
    model_size: str
    files: dict[str, dict[str, object]]
    manifest_checksum: str

    def directory(self, models_dir: Path) -> Path:
        return models_dir / self.model_id / self.model_revision

    def metadata(self) -> dict[str, object]:
        return {
            "modelId": self.model_id,
            "modelName": f"whisper-{self.model_size}",
            "modelVersion": self.model_revision[:12],
            "upstreamModelId": self.upstream_model_id,
            "modelRevision": self.model_revision,
            "inferenceRuntime": INFERENCE_RUNTIME,
            "artifactManifestChecksum": self.manifest_checksum,
            "artifactFiles": {k: v["sha256"] for k, v in self.files.items()},
            "modelSize": self.model_size,
            "supportedLanguages": list(SUPPORTED_LANGUAGES),
            "modelKind": "PRETRAINED_MODEL",
            "license": "MIT",
            "evaluationStatus": "EVALUATED_ON_GENERATED_AUDIO",
            "approvalStatus": "TECHNICAL_DEMO_ONLY",
        }


def _canonical(obj: object) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def load_manifest() -> dict[str, SttModelSpec]:
    data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    out: dict[str, SttModelSpec] = {}
    for mid, m in data["models"].items():
        checksum = hashlib.sha256(_canonical({"modelId": mid, **m}).encode("utf-8")).hexdigest()
        out[mid] = SttModelSpec(mid, m["upstreamModelId"], m["modelRevision"], m["modelSize"], m["files"], checksum)
    return out


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


_verified: dict[str, tuple[int, ...]] = {}
_verify_lock = threading.Lock()


def verify_model_files(spec: SttModelSpec, models_dir: Path) -> Path:
    """필요 파일 전부의 존재·크기·SHA-256 확인. 같은 파일(크기·mtime)은 프로세스당 한 번만 해시한다."""
    d = spec.directory(models_dir)
    stamps: list[int] = []
    for name, meta in spec.files.items():
        p = d / name
        if not p.is_file():
            raise SttModelUnavailable("MODEL_NOT_INSTALLED", f"{spec.model_id}/{name}")
        st = p.stat()
        if st.st_size != meta["size"]:
            raise SttModelUnavailable("MODEL_CHECKSUM_MISMATCH", f"{spec.model_id}/{name} size")
        stamps += [st.st_size, int(st.st_mtime_ns)]
    key = f"{d}"
    with _verify_lock:
        if _verified.get(key) == tuple(stamps):
            return d
        for name, meta in spec.files.items():
            if sha256_file(d / name) != meta["sha256"]:
                raise SttModelUnavailable("MODEL_CHECKSUM_MISMATCH", f"{spec.model_id}/{name}")
        _verified[key] = tuple(stamps)
    return d


def reset_verification_cache() -> None:
    with _verify_lock:
        _verified.clear()
