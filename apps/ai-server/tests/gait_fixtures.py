"""STEP 12 보행 테스트 공통 도구 — Synthetic(실제 사람 데이터 아님)."""

from __future__ import annotations

from typing import Any

from app.analysis.gait.engine import GaitRequest, analyze_gait
from app.analysis.gait.synthetic import SyntheticGait, SyntheticGaitConfig, generate
from app.analysis.gait.temporal_metrics import Ev

POSE_MODEL = {
    "name": "pose_landmarker_full",
    "variant": "FULL",
    "version": "1",
    "checksum": "0" * 64,
    "sdk_version": "0.10.21",
}


def req(
    view: str = "LEFT_SIDE",
    direction: str = "IMAGE_LEFT_TO_RIGHT",
    mode: str = "OVERGROUND",
    mirrored: bool | None = False,
) -> GaitRequest:
    return GaitRequest(
        motion_session_id="0de30000-0000-7000-8000-000000000001",
        capture_view=view,
        walking_direction=direction,
        walking_mode=mode,
        camera_mirrored=mirrored,
        landmark_source="SYNTHETIC_TEST",
        capture_protocol_version="1.0",
        coordinate_schema_version="1.0",
        pose_model=POSE_MODEL,
    )


def run(
    cfg: SyntheticGaitConfig | None = None, request: GaitRequest | None = None, **kw: Any
) -> tuple[dict[str, Any], SyntheticGait]:
    g = generate(cfg or SyntheticGaitConfig())
    r = analyze_gait(g.frames, request or req(), input_artifact_hash="a" * 64, **kw)
    return r, g


def ics(*pairs: tuple[str, float], segment: int = 0) -> list[Ev]:
    """(side, tMs) → INITIAL_CONTACT_PROXY 이벤트."""
    return [Ev(f"{s[0]}-IC-{i:03d}", "INITIAL_CONTACT_PROXY", s, segment, t) for i, (s, t) in enumerate(pairs)]


def fo(side: str, t: float, segment: int = 0, k: int = 0) -> Ev:
    return Ev(f"{side[0]}-FO-{k:03d}", "FOOT_OFF_PROXY", side, segment, t)


def accepted(r: dict[str, Any], event_type: str | None = None, side: str | None = None) -> list[dict[str, Any]]:
    return [
        e
        for e in r["events"]
        if e["accepted"]
        and (event_type is None or e["eventType"] == event_type)
        and (side is None or e["bodySide"] == side)
    ]
