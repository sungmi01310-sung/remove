"""개발용 실제 데이터 Import 도구(개발자 로컬 전용 — 서버로 영상을 보내지 않는다).

방법 A — 로컬 영상 파일: OpenCV 디코딩 → 프레임별 실제 타임스탬프(CAP_PROP_POS_MSEC, 가변 FPS 대응) →
  STEP 08과 같은 MediaPipe Pose Landmarker(FULL, 체크섬 검증) VIDEO 모드 추론 → 33개 Landmark → 품질 표시 → Recording
  저장.
  미검출 프레임은 normalized=null(성공 프레임처럼 저장하지 않음).
방법 B — 브라우저 개발 모드에서 내보낸 Landmark JSON(remove-dev-landmarks/1) → Recording 변환.

공통: source는 CONSENTED_DEMO(동의 참조 필수) 또는 LICENSED_PUBLIC_DATASET(라이선스 참조 필수).
STEP 08의 카메라·좌표 저장 동의는 모델 학습 동의가 아니다 — 학습용 별도 동의 참조가 없으면 거부한다.
참여자 이름·연락처·이메일은 받지 않는다(가명 ID만). 결과 파일은 datasets/local(.gitignore)에만 저장한다.
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

from app.engines.pose_estimation import file_sha256, to_tuples
from app.engines.pose_landmarks import POSE_MODEL_FILE_VERSION, POSE_MODEL_FILES, POSE_MODEL_NAME
from app.ml.exercise_classification.constants import CLASS_CODES
from training.exercise_classification.data.recordings import frames_checksum, validate_recording

BROWSER_EXPORT_FORMAT = "remove-dev-landmarks/1"


class ImportError_(ValueError):
    pass


def _check_source(source: str, consent: str | None, license_ref: str | None, label: str) -> None:
    if source not in ("CONSENTED_DEMO", "LICENSED_PUBLIC_DATASET"):
        raise ImportError_("source must be CONSENTED_DEMO or LICENSED_PUBLIC_DATASET (SYNTHETIC은 생성기로만)")
    if source == "CONSENTED_DEMO" and not consent:
        raise ImportError_("consentReference(모델 학습용 별도 동의 기록 ID)가 필요합니다")
    if source == "LICENSED_PUBLIC_DATASET" and not license_ref:
        raise ImportError_("licenseReference(데이터셋 이름·버전·라이선스)가 필요합니다")
    if label not in CLASS_CODES and label != "UNKNOWN_EVAL":
        raise ImportError_(f"label must be one of {CLASS_CODES} or UNKNOWN_EVAL")


def _finish(meta: dict, frames: list[dict], segments: list[int] | None) -> dict:
    t = [f["relativeTimeMs"] for f in frames]
    dur = float(t[-1] - t[0]) if len(t) > 1 else 0.0
    rec = {
        **meta,
        "recordingDurationMs": round(dur, 3),
        "frameCount": len(frames),
        "effectiveFps": round((len(frames) - 1) / (dur / 1000.0), 3) if dur > 0 else None,
        "frames": frames,
        "frameSegments": segments,
        "artifactChecksum": frames_checksum(frames, segments),
    }
    errs = validate_recording(rec)
    if errs:
        raise ImportError_(f"invalid recording: {errs}")
    return rec


def import_video(
    video: Path,
    model_dir: Path,
    *,
    participant_id: str,
    recording_id: str,
    label: str,
    body_side: str,
    capture_view: str,
    source: str,
    consent_reference: str | None,
    license_reference: str | None,
    active_start_ms: float | None = None,
    active_end_ms: float | None = None,
    variant: str = "FULL",
) -> dict:
    _check_source(source, consent_reference, license_reference, label)
    import cv2  # mediapipe 의존성
    from mediapipe import Image, ImageFormat
    from mediapipe.tasks.python.core.base_options import BaseOptions
    from mediapipe.tasks.python.vision import PoseLandmarker, PoseLandmarkerOptions
    from mediapipe.tasks.python.vision.core.vision_task_running_mode import VisionTaskRunningMode

    fname, sha = POSE_MODEL_FILES[variant]
    model_path = model_dir / fname
    if not model_path.is_file() or file_sha256(model_path) != sha:
        raise ImportError_("pose model file missing or checksum mismatch (yarn setup:pose-models)")
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise ImportError_("cannot open video")
    options = PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_buffer=model_path.read_bytes(), delegate=BaseOptions.Delegate.CPU),
        running_mode=VisionTaskRunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.5,
        min_pose_presence_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    frames: list[dict] = []
    last_ts = -1
    with PoseLandmarker.create_from_options(options) as lm:
        i = 0
        while True:
            ok, bgr = cap.read()
            if not ok:
                break
            ts = float(cap.get(cv2.CAP_PROP_POS_MSEC))  # 실제 프레임 시각(가변 FPS)
            ts_int = int(round(ts))
            if not math.isfinite(ts) or ts_int <= last_ts:
                continue  # 단조 증가하지 않는 시각은 버림(MediaPipe VIDEO 모드 요구)
            last_ts = ts_int
            h, w = bgr.shape[:2]
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            res = lm.detect_for_video(Image(image_format=ImageFormat.SRGB, data=rgb), ts_int)
            norm = to_tuples(res.pose_landmarks[0]) if res.pose_landmarks else None
            frames.append(
                {
                    "frameIndex": i,
                    "relativeTimeMs": float(ts_int),
                    "sourceMediaTimeMs": ts,
                    "inferenceDurationMs": 0.0,
                    "frameWidth": w,
                    "frameHeight": h,
                    "detectedPoseCount": 0 if norm is None else 1,
                    "normalized": norm,
                    "world": None,
                    "qualityFlags": ["NO_POSE"] if norm is None else [],
                }
            )
            i += 1
    cap.release()
    if not frames:
        raise ImportError_("no decodable frames")
    t0 = frames[0]["relativeTimeMs"]
    for f in frames:
        f["relativeTimeMs"] = round(f["relativeTimeMs"] - t0, 3)
    meta = {
        "sampleId": recording_id,
        "pseudonymousParticipantId": participant_id,
        "recordingId": recording_id,
        "parentSampleId": recording_id,
        "source": source,
        "label": label,
        "subtype": None,
        "bodySide": body_side,
        "captureView": capture_view,
        "captureProtocol": "STEP11_VIDEO_IMPORT_1",
        "captureTimestamp": None,
        "modelName": POSE_MODEL_NAME,
        "modelVersion": f"{variant}:{POSE_MODEL_FILE_VERSION}:{sha[:12]}",
        "consentReference": consent_reference,
        "licenseReference": license_reference,
        "activeStartMs": active_start_ms,
        "activeEndMs": active_end_ms,
        "sourceVideoSha256": hashlib.sha256(video.read_bytes()).hexdigest(),
    }
    return _finish(meta, frames, None)


def import_browser_export(path: Path, *, label: str | None = None) -> dict:
    """브라우저 개발 모드(/developer/dataset-capture)에서 내보낸 파일 → Recording."""
    d = json.loads(path.read_text(encoding="utf-8"))
    if d.get("format") != BROWSER_EXPORT_FORMAT:
        raise ImportError_("unsupported export format")
    m = d["metadata"]
    lab = label or m["label"]
    _check_source(m["source"], m.get("consentReference"), m.get("licenseReference"), lab)
    for k in ("name", "email", "phone"):
        if k in m:
            raise ImportError_(f"personal field not allowed: {k}")
    frames = d["frames"]
    segs = [int(f.pop("segmentIndex", 0)) for f in frames]
    meta = {
        "sampleId": m["recordingId"],
        "pseudonymousParticipantId": m["pseudonymousParticipantId"],
        "recordingId": m["recordingId"],
        "parentSampleId": m["recordingId"],
        "source": m["source"],
        "label": lab,
        "subtype": m.get("subtype"),
        "bodySide": m["bodySide"],
        "captureView": m["captureView"],
        "captureProtocol": m.get("captureProtocol", "STEP11_BROWSER_EXPORT_1"),
        "captureTimestamp": m.get("captureTimestamp"),
        "modelName": m["modelName"],
        "modelVersion": m["modelVersion"],
        "consentReference": m.get("consentReference"),
        "licenseReference": m.get("licenseReference"),
        "activeStartMs": m.get("activeStartMs"),
        "activeEndMs": m.get("activeEndMs"),
    }
    return _finish(meta, frames, segs if any(segs) else None)
