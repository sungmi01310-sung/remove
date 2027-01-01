"""STEP 08 좌표 배치(gzip JSON chunk) 읽기 → NumPy 배열.

- 압축 해제는 크기 상한을 두고 스트리밍으로 읽는다(zip bomb 방지). 상한 초과 시 입력 오류.
- 배치 구조는 STEP 08 계약(LandmarkBatchRequest schema 1.0). 관절 33개 × [x, y, z, visibility, presence].
- 미검출 프레임(좌표 null)은 NaN으로 채운 '검출 안 됨' 프레임으로 둔다(이전 값으로 채우지 않음).
- world 좌표는 읽되 2D 측정에 섞지 않는다(별도 배열).
"""

from __future__ import annotations

import gzip
import io
import json
from collections.abc import Iterable
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.engines.base import EngineInputError

LANDMARK_COUNT = 33


@dataclass
class FrameArrays:
    """N개 프레임. 좌표 배열의 NaN은 '값 없음'."""

    relative_time_ms: NDArray[np.float64]  # (N,)
    frame_index: NDArray[np.int64]  # (N,)
    segment_index: NDArray[np.int64]  # (N,)
    sequence_number: NDArray[np.int64]  # (N,) 배치 번호
    frame_width: NDArray[np.float64]  # (N,)
    frame_height: NDArray[np.float64]  # (N,)
    detected: NDArray[np.bool_]  # (N,)
    normalized: NDArray[np.float64]  # (N, 33, 5)
    world: NDArray[np.float64]  # (N, 33, 5)
    visibility_provided: bool

    @property
    def count(self) -> int:
        return int(self.relative_time_ms.size)


def gunzip_limited(data: bytes, max_bytes: int) -> bytes:
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as gz:
        out = gz.read(max_bytes + 1)
    if len(out) > max_bytes:
        raise EngineInputError("decompressed chunk exceeds size limit")
    return out


def _tuples(value: object) -> NDArray[np.float64] | None:
    if value is None:
        return None
    if not isinstance(value, list) or len(value) != LANDMARK_COUNT:
        raise EngineInputError("landmarks must have 33 entries")
    arr = np.full((LANDMARK_COUNT, 5), np.nan, dtype=np.float64)
    for i, t in enumerate(value):
        if not isinstance(t, list) or len(t) != 5:
            raise EngineInputError("landmark tuple must have 5 values")
        for j, v in enumerate(t):
            if v is None:
                continue
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise EngineInputError("landmark values must be numbers or null")
            arr[i, j] = float(v)
    return arr


def read_chunks(
    chunks: Iterable[tuple[int, bytes]], *, max_chunk_bytes: int, max_total_bytes: int, max_frames: int
) -> FrameArrays:
    """gzip 좌표 묶음 → FrameArrays. 묶음 하나와 전체의 압축 해제 크기를 제한한다."""
    total = 0
    payloads: list[tuple[int, bytes]] = []
    for seq, gz in chunks:
        raw = gunzip_limited(gz, max_chunk_bytes)
        total += len(raw)
        if total > max_total_bytes:
            raise EngineInputError("decompressed input exceeds size limit")
        payloads.append((seq, raw))
    return parse_batches(payloads, max_frames)


def parse_batches(payloads: list[tuple[int, bytes]], max_frames: int) -> FrameArrays:
    """[(sequenceNumber, json bytes)] → FrameArrays. 배치 순번 순서로 이어 붙인다."""
    times: list[float] = []
    fidx: list[int] = []
    seg: list[int] = []
    seqs: list[int] = []
    widths: list[float] = []
    heights: list[float] = []
    det: list[bool] = []
    norms: list[NDArray[np.float64]] = []
    worlds: list[NDArray[np.float64]] = []
    vis_provided = False
    empty = np.full((LANDMARK_COUNT, 5), np.nan)
    for seq, raw in sorted(payloads, key=lambda p: p[0]):
        try:
            batch = json.loads(raw)
        except (ValueError, UnicodeDecodeError) as exc:
            raise EngineInputError("chunk is not valid JSON") from exc
        if (
            not isinstance(batch, dict)
            or batch.get("schemaVersion") != "1.0"
            or not isinstance(batch.get("frames"), list)
        ):
            raise EngineInputError("unsupported landmark batch schema")
        segment = int(batch.get("segmentIndex", 0))
        for f in batch["frames"]:
            if len(times) >= max_frames:
                raise EngineInputError("too many frames")
            if not isinstance(f, dict):
                raise EngineInputError("frame must be an object")
            n = _tuples(f.get("normalized"))
            w = _tuples(f.get("world"))
            detected = int(f.get("detectedPoseCount", 0)) > 0 and n is not None
            if n is not None and np.isfinite(n[:, 3]).any():
                vis_provided = True
            times.append(float(f.get("relativeTimeMs", np.nan)))
            fidx.append(int(f.get("frameIndex", -1)))
            seg.append(segment)
            seqs.append(int(seq))
            widths.append(float(f.get("frameWidth", np.nan)))
            heights.append(float(f.get("frameHeight", np.nan)))
            det.append(detected)
            norms.append(n if n is not None else empty)
            worlds.append(w if w is not None else empty)
    if not times:
        raise EngineInputError("no frames in input")
    return FrameArrays(
        relative_time_ms=np.asarray(times, dtype=np.float64),
        frame_index=np.asarray(fidx, dtype=np.int64),
        segment_index=np.asarray(seg, dtype=np.int64),
        sequence_number=np.asarray(seqs, dtype=np.int64),
        frame_width=np.asarray(widths, dtype=np.float64),
        frame_height=np.asarray(heights, dtype=np.float64),
        detected=np.asarray(det, dtype=bool),
        normalized=np.stack(norms),
        world=np.stack(worlds),
        visibility_provided=vis_provided,
    )
