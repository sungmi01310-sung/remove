"""Recording 표준 형식(STEP 08 좌표 프레임) ↔ FrameArrays.

Recording(dict): 메타데이터 + frames(STEP 08 PoseFrameRecord 형식). 개인 식별 정보(이름·연락처·이메일)는 넣지 않는다.
FrameArrays 변환은 서버와 같은 parse_batches를 거친다(학습·추론 전처리 동일).
"""

from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path

from app.ml.exercise_classification.constants import canonical_json, sha256_text
from app.preprocessing.landmark_reader import FrameArrays, parse_batches

REQUIRED_META = (
    "sampleId",
    "pseudonymousParticipantId",
    "recordingId",
    "parentSampleId",
    "source",
    "label",
    "bodySide",
    "captureView",
    "captureProtocol",
    "captureTimestamp",
    "recordingDurationMs",
    "frameCount",
    "effectiveFps",
    "modelName",
    "modelVersion",
    "consentReference",
    "licenseReference",
    "artifactChecksum",
)
SOURCES = ("CONSENTED_DEMO", "LICENSED_PUBLIC_DATASET", "SYNTHETIC")
FORBIDDEN_META_KEYS = (
    "name",
    "email",
    "phone",
    "patientId",
    "userId",
    "organizationId",
    "selectedExerciseType",
    "exerciseVersionId",
)
MAX_FRAMES = 20_000


def frames_checksum(frames: list[dict], segments: list[int] | None = None) -> str:
    return sha256_text(canonical_json({"frames": frames, "segments": segments}))


def to_frame_arrays(rec: dict, per_batch: int = 30) -> FrameArrays:
    """frames(+선택적 프레임별 segmentIndex)를 STEP 08 배치 JSON으로 만들어 서버와 같은 parser로 읽는다."""
    frames = rec["frames"]
    segs = rec.get("frameSegments") or [0] * len(frames)
    payloads = []
    seq = 0
    k = 0
    while k < len(frames):
        seg = segs[k]
        chunk = []
        while k < len(frames) and segs[k] == seg and len(chunk) < per_batch:
            chunk.append(frames[k])
            k += 1
        seq += 1
        b = {
            "schemaVersion": "1.0",
            "sequenceNumber": seq,
            "segmentIndex": int(seg),
            "frameCount": len(chunk),
            "frames": chunk,
        }
        payloads.append((seq, json.dumps(b).encode()))
    return parse_batches(payloads, MAX_FRAMES)


def write_recording(rec: dict, path: Path) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = gzip.compress(json.dumps(rec, separators=(",", ":")).encode("utf-8"), mtime=0)
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def read_recording(path: Path) -> dict:
    return json.loads(gzip.decompress(path.read_bytes()).decode("utf-8"))


def validate_recording(rec: dict) -> list[str]:
    """메타데이터·프레임 검증. 빈 목록이면 통과."""
    errs: list[str] = []
    for k in REQUIRED_META:
        if k not in rec:
            errs.append(f"missing:{k}")
    for k in FORBIDDEN_META_KEYS:
        if k in rec:
            errs.append(f"forbidden:{k}")
    if rec.get("source") not in SOURCES:
        errs.append("invalid:source")
    if rec.get("source") == "CONSENTED_DEMO" and not rec.get("consentReference"):
        errs.append("missing:consentReference")
    if rec.get("source") == "LICENSED_PUBLIC_DATASET" and not rec.get("licenseReference"):
        errs.append("missing:licenseReference")
    frames = rec.get("frames")
    if not isinstance(frames, list) or not frames:
        errs.append("invalid:frames")
        return errs
    if len(frames) > MAX_FRAMES:
        errs.append("invalid:tooManyFrames")
    last = None
    for f in frames:
        t = f.get("relativeTimeMs")
        if not isinstance(t, (int, float)) or t != t:
            errs.append("invalid:timestamp")
            break
        if last is not None and t <= last:
            errs.append("invalid:timestampOrder")
            break
        last = t
        n = f.get("normalized")
        if n is not None and (not isinstance(n, list) or len(n) != 33):
            errs.append("invalid:landmarks")
            break
        if n is None and f.get("detectedPoseCount", 0):
            errs.append("invalid:detectedWithoutLandmarks")
            break
    if rec.get("frameCount") != len(frames):
        errs.append("invalid:frameCount")
    if rec.get("artifactChecksum") != frames_checksum(frames, rec.get("frameSegments")):
        errs.append("invalid:artifactChecksum")
    return errs
