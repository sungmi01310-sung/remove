"""STEP 12 보행 분석 계약 Fixture 생성.

  python scripts/export_gait_fixtures.py          # 계약 Fixture 갱신
  python scripts/export_gait_fixtures.py --check  # 커밋된 파일과 다르면 exit 1

출력(packages/shared-types/contracts/fixtures):
- valid/gait-analysis-input.json, valid/gait-analysis-output.json — Synthetic Landmark Sequence(seed 고정)로
  실제 gait-analysis 엔진을 실행한 결과. 실제 사람 보행·MediaPipe 결과가 아니다(reason에 명시).
  실행 시간 필드는 고정값, timeSeries(대용량 — Worker가 Object Storage에 저장)는 null로 둔다.
- invalid/gait-*.json — 점수·정상 판정·cm 단위·분석 주체 변조·외부 URL·지원하지 않는 값 거부.
"""

from __future__ import annotations

import copy
import gzip
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
CONTRACTS = ROOT / "packages" / "shared-types" / "contracts"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.analysis.gait.synthetic import SyntheticGaitConfig, generate, to_landmark_batches  # noqa: E402
from app.core.config import Settings  # noqa: E402
from app.engines.gait_analysis import GaitAnalysisEngine, GaitJob  # noqa: E402
from app.schemas.gait import GaitAnalysisInput, GaitAnalysisOutput  # noqa: E402

SESSION = "01940000-0000-7000-8000-0000000000ee"
ORG = "01940000-0000-7000-8000-000000000001"
POSE_MODEL = {
    "name": "mediapipe-pose-landmarker",
    "variant": "FULL",
    "version": "float16/1",
    "checksum": "4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad",
    "sdkVersion": "0.10.22",
}


def build() -> dict[Path, str]:
    g = generate(SyntheticGaitConfig(duration_s=6.0, seed=20270112))
    chunks = [(i + 1, gzip.compress(b, mtime=0)) for i, b in enumerate(to_landmark_batches(g, 90))]
    refs = []
    for seq, data in chunks:
        digest = hashlib.sha256(data).hexdigest()
        refs.append(
            {
                "bucket": "remove-private",
                "key": f"organizations/{ORG}/motion-sessions/{SESSION}/chunks/"
                f"{seq:06d}-01940000-0000-7000-8000-{seq:012d}-{digest[:12]}.json.gz",
                "sizeBytes": len(data),
                "sha256": digest,
                "sequenceNumber": seq,
            }
        )
    payload_in: dict[str, Any] = {
        "motionSessionId": SESSION,
        "captureView": "LEFT_SIDE",
        "walkingDirection": "IMAGE_LEFT_TO_RIGHT",
        "walkingMode": "OVERGROUND",
        "cameraMirrored": False,
        "captureProtocolVersion": "1.0",
        "algorithmVersion": "1.0.0",
        "landmarkSource": "SYNTHETIC_TEST",
        "coordinateSchemaVersion": "1.0",
        "poseModel": POSE_MODEL,
        "chunks": refs,
    }
    inp = GaitAnalysisInput.model_validate(payload_in)
    out = GaitAnalysisEngine(Settings()).run(GaitJob(inp, chunks), None).gait
    assert out is not None
    out = json.loads(json.dumps(out))
    out["processingTimeMs"] = 1.0
    out["stageTimingsMs"] = {k: 0.1 for k in sorted(out["stageTimingsMs"])}
    out["timeSeries"] = None
    GaitAnalysisOutput.model_validate(out)
    synthetic = "Synthetic Landmark Sequence(seed 20270112, 측면 직선 보행 6초)로 실제 엔진을 실행한 결과 — 실제 사람·MediaPipe 결과 아님"
    valid = {
        "gait-analysis-input.json": {"model": "GaitAnalysisInput", "reason": synthetic, "payload": payload_in},
        "gait-analysis-output.json": {"model": "GaitAnalysisOutput", "reason": synthetic, "payload": out},
    }

    def mutate(base: dict[str, Any], fn) -> dict[str, Any]:  # type: ignore[no-untyped-def]
        p = copy.deepcopy(base)
        fn(p)
        return p

    invalid = {
        "gait-output-score-field.json": ("GaitAnalysisOutput", "정의되지 않은 보행 점수 필드 거부", True,
                                         mutate(out, lambda p: p.__setitem__("gaitScore", 87))),
        "gait-output-normal-status.json": ("GaitAnalysisOutput", "정상/비정상 판정 상태값 거부", True,
                                           mutate(out, lambda p: p.__setitem__("qualityStatus", "NORMAL"))),
        "gait-output-centimeter-metric.json": ("GaitAnalysisOutput", "공간 보정 없는 cm 단위 Metric 거부", True,
                                               mutate(out, lambda p: p["metrics"].append({"code": "STEP_LENGTH_CM", "value": 61.0, "unit": "cm"}))),
        "gait-output-wrong-analysis-source.json": ("GaitAnalysisOutput", "분석 주체는 SERVER_GEOMETRY만 허용", True,
                                                   mutate(out, lambda p: p.__setitem__("analysisSource", "CLIENT_MODEL"))),
        "gait-output-heel-strike-event.json": ("GaitAnalysisOutput", "Proxy가 아닌 실제 접촉 이벤트 이름 거부", True,
                                               mutate(out, lambda p: p["events"][0].__setitem__("eventType", "HEEL_STRIKE"))),
        "gait-output-stance-over-100.json": ("GaitAnalysisOutput", "Stance Proxy 비율 0~100 위반 거부", True,
                                             mutate(out, lambda p: next(c for c in p["strideSummary"]["cycles"] if c["cycleStatus"] == "COMPLETE").__setitem__("stanceProxyPercent", 120.0))),
        "gait-input-external-url.json": ("GaitAnalysisInput", "외부 URL chunk 키 거부", True,
                                         mutate(payload_in, lambda p: p["chunks"][0].__setitem__("key", "https://example.com/x.json.gz"))),
        "gait-input-unknown-mode.json": ("GaitAnalysisInput", "지원하지 않는 보행 모드 값 거부", True,
                                         mutate(payload_in, lambda p: p.__setitem__("walkingMode", "RUNNING"))),
    }  # fmt: skip
    render = lambda o: json.dumps(o, indent=2, ensure_ascii=False) + "\n"  # noqa: E731
    files = {CONTRACTS / "fixtures" / "valid" / n: render(v) for n, v in valid.items()}
    files[CONTRACTS / "fixtures" / "gait-synthetic-frames.json"] = pipeline_frames()
    for n, (model, reason, detectable, payload) in invalid.items():
        files[CONTRACTS / "fixtures" / "invalid" / n] = render(
            {"model": model, "reason": reason, "schemaDetectable": detectable, "payload": payload}
        )
    return files


def pipeline_frames() -> str:
    """파이프라인·브라우저 E2E 입력: STEP 08 PoseFrameRecord 형식(30 FPS 측면 보행 6초) + 생성기 정답 이벤트."""
    cfg = SyntheticGaitConfig(duration_s=6.0, fps=30.0, fps_jitter=0.0, seed=20270113, noise_px=1.0)
    g = generate(cfg)
    f = g.frames
    frames = []
    for i in range(f.count):
        t = round(float(f.relative_time_ms[i]), 1)
        det = bool(f.detected[i])
        norm = [[round(float(v), 5) for v in row] for row in f.normalized[i]] if det else None
        frames.append(
            {
                "frameIndex": int(f.frame_index[i]),
                "relativeTimeMs": t,
                "sourceMediaTimeMs": t,
                "inferenceDurationMs": 9,
                "frameWidth": int(f.frame_width[i]),
                "frameHeight": int(f.frame_height[i]),
                "detectedPoseCount": 1 if det else 0,
                "normalized": norm,
                "world": None,
                "qualityFlags": [] if det else ["NO_POSE"],
            }
        )
    out = {
        "reason": "Synthetic Landmark Sequence(seed 20270113, 측면 왼쪽→오른쪽 보행 6초, 30 FPS) — 실제 사람·MediaPipe 결과 아님",
        "captureView": cfg.capture_view,
        "walkingDirection": cfg.direction,
        "truth": [{**e, "tMs": round(e["tMs"], 1)} for e in g.truth],
        "frames": frames,
    }
    return json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n"


# gzip 압축 바이트에서 나온 값(zlib 빌드에 따라 플랫폼별로 다를 수 있음) — 분석 수치와 무관하므로 --check에서 제외
_COMPRESSION_DERIVED = frozenset({"sha256", "key", "sizeBytes", "inputArtifactHash"})


def _same(a: object, b: object) -> bool:
    """구조·문자열·정수는 정확히, 실수는 허용 오차(플랫폼 SIMD·libm 마지막 자릿수 차이)로 비교."""
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(k in _COMPRESSION_DERIVED or _same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b, strict=True))
    if isinstance(a, float) or isinstance(b, float):
        if not (isinstance(a, (int, float)) and isinstance(b, (int, float))):
            return False
        return abs(a - b) <= 1e-6 + 1e-9 * max(abs(a), abs(b))
    return a == b


def main() -> int:
    files = build()
    if "--check" in sys.argv:
        stale = [
            p
            for p, c in files.items()
            if not p.exists() or not _same(json.loads(p.read_text(encoding="utf-8")), json.loads(c))
        ]
        for p in stale:
            print(f"[gait] {p.relative_to(ROOT)} is out of date. Run scripts/export_gait_fixtures.py")
        if not stale:
            print("[gait] fixtures up to date")
        return 1 if stale else 0
    for p, c in files.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(c, encoding="utf-8", newline="\n")
        print(f"[gait] wrote {p.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
