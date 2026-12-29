"""POSE_ESTIMATION 엔진 — MediaPipe Pose Landmarker (IMAGE 모드, CPU).

용도: 허가된 테스트 이미지(예: MediaPipe 공식 테스트 자산 pose.jpg)로 서버 측 모델 실행을 진단한다.
실시간 웹캠 추론은 브라우저(@mediapipe/tasks-vision)에서 하며, 서버로 카메라 프레임을 보내지 않는다.

- 실제 모델 파일(.task)을 SHA-256으로 검증한 뒤에만 로드한다. 파일이 없거나 체크섬이 다르면 사용 불가로 보고하고
  합성 좌표를 만들지 않는다.
- mediapipe 패키지를 import할 수 없는 환경(예: 네이티브 라이브러리 차단)에서는 MEDIAPIPE_UNAVAILABLE로 비활성.
- 미검출이면 좌표는 null + NO_POSE(이전 값으로 채우지 않음).
- 품질 플래그는 촬영·추적 품질 안내이며 신체 상태 판정이 아니다.
- 결과 source는 SYNTHETIC_TEST(= STEP 07 계약에서 '환자 데이터가 아닌 개발·테스트 입력'), 좌표 출처는 SERVER_MODEL.
- production에서는 사용할 수 없다(AI_POSE_ENGINE_ENABLED + 비운영 환경).
"""

from __future__ import annotations

import hashlib
import math
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.core.config import Settings
from app.core.exceptions import AppError
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineMetric, EngineOutput
from app.engines.pose_landmarks import (
    KEY_BODY_LANDMARKS,
    POSE_LANDMARK_COUNT,
    POSE_MODEL_FILE_VERSION,
    POSE_MODEL_FILES,
    POSE_MODEL_NAME,
    TRACKING_VISIBLE_RATIO,
    VISIBILITY_THRESHOLD,
)

APP_ROOT = Path(__file__).resolve().parents[2]  # apps/ai-server
ALLOWED_IMAGE_MIME = {"image/jpeg", "image/png"}
_JPEG = b"\xff\xd8\xff"
_PNG = b"\x89PNG\r\n\x1a\n"


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _score(v: Any) -> float | None:
    return float(v) if isinstance(v, (int, float)) and math.isfinite(v) else None


def _prob(v: float | None) -> float | None:
    return v if v is None or 0 <= v <= 1 else None


def to_tuples(landmarks: Any) -> list[list[float | None]] | None:
    """33개이고 x·y·z가 모두 유한할 때만 [x,y,z,visibility,presence] 목록. 아니면 None."""
    if landmarks is None or len(landmarks) != POSE_LANDMARK_COUNT:
        return None
    out: list[list[float | None]] = []
    for lm in landmarks:
        x, y, z = getattr(lm, "x", None), getattr(lm, "y", None), getattr(lm, "z", None)
        if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (x, y, z)):
            return None
        vis, pres = _score(getattr(lm, "visibility", None)), _score(getattr(lm, "presence", None))
        # 계약 범위(0~1) 밖 점수는 확률로 해석할 수 없으므로 null(값을 임의로 자르지 않음)
        out.append([float(x), float(y), float(z), _prob(vis), _prob(pres)])
    return out


def assess_quality(normalized: list[list[float | None]] | None, detected: int, raw_length: int | None) -> list[str]:
    """프론트엔드 utils/landmark-processing.ts assessQuality와 같은 규칙."""
    if detected == 0:
        return ["NO_POSE"]
    if normalized is None:
        missing = raw_length is not None and raw_length != POSE_LANDMARK_COUNT
        return ["MISSING_LANDMARKS"] if missing else ["INVALID_COORDINATES"]
    flags: list[str] = []
    if detected > 1:
        flags.append("MULTIPLE_POSES_DETECTED")

    def visible(t: list[float | None]) -> bool:
        return t[3] is None or t[3] >= VISIBILITY_THRESHOLD

    def in_frame(t: list[float | None]) -> bool:
        return 0 <= t[0] <= 1 and 0 <= t[1] <= 1  # type: ignore[operator]

    visible_count = sum(1 for t in normalized if visible(t))
    out_of_frame = sum(1 for t in normalized if not in_frame(t))
    if visible_count < len(normalized):
        flags.append("LOW_VISIBILITY")
    key_usable = sum(1 for i in KEY_BODY_LANDMARKS if visible(normalized[i]) and in_frame(normalized[i]))
    if out_of_frame > 0:
        flags.append("OUT_OF_FRAME")
    if key_usable / len(KEY_BODY_LANDMARKS) < 1:
        flags.append("PARTIAL_BODY")
    _ = TRACKING_VISIBLE_RATIO  # 추적 상태 표시는 프론트엔드 전용(서버 결과는 플래그만)
    return flags


@dataclass
class _Validated:
    image_bytes: bytes


@dataclass
class _Raw:
    width: int
    height: int
    landmarks: Any
    world: Any
    pose_count: int
    inference_ms: float


class PoseEstimationEngine(AnalysisEngine):
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._variant = settings.pose_model_variant
        file_name, self._expected_sha = POSE_MODEL_FILES[self._variant]
        model_dir = Path(settings.pose_model_dir)
        self._model_path = (model_dir if model_dir.is_absolute() else APP_ROOT / model_dir) / file_name
        self._sdk_version: str | None = None
        self._landmarker: Any = None
        self._lock = threading.Lock()
        self._state: tuple[bool, str | None] | None = None
        self.info = EngineInfo(
            analysis_type="POSE_ESTIMATION",
            engine_name="mediapipe-pose-landmarker-image",
            engine_version="1.0.0",
            kind="AI_MODEL",
            result_source="SYNTHETIC_TEST",
            requires_storage=True,
            model_name=POSE_MODEL_NAME,
            model_version=f"{self._variant.lower()}/{POSE_MODEL_FILE_VERSION}",
        )

    # ── 가용성 ──
    def health_check(self) -> tuple[bool, str | None]:
        if self._settings.environment == "production":
            return False, "DISABLED_IN_PRODUCTION"
        if not self._settings.pose_engine_enabled:
            return False, "DISABLED_BY_CONFIG"
        if self._state is None:
            self._state = self._probe()
        return self._state

    def _probe(self) -> tuple[bool, str | None]:
        if not self._model_path.is_file():
            return False, "MODEL_NOT_FOUND"
        if file_sha256(self._model_path) != self._expected_sha:
            return False, "MODEL_CHECKSUM_MISMATCH"
        try:
            import mediapipe  # noqa: PLC0415 - 선택 의존성: import 실패를 엔진 비활성으로 격리

            self._sdk_version = str(getattr(mediapipe, "__version__", "unknown"))
        except Exception:  # noqa: BLE001 - 네이티브 라이브러리 차단·미설치 등
            return False, "MEDIAPIPE_UNAVAILABLE"
        return True, None

    @property
    def model_path(self) -> Path:
        return self._model_path

    def _ensure_landmarker(self) -> Any:
        with self._lock:
            if self._landmarker is not None:
                return self._landmarker
            ok, reason = self.health_check()
            if not ok:
                raise AppError("ENGINE_UNAVAILABLE", status_code=422, retryable=False)
            from mediapipe.tasks.python.core.base_options import BaseOptions  # noqa: PLC0415
            from mediapipe.tasks.python.vision import PoseLandmarker, PoseLandmarkerOptions  # noqa: PLC0415
            from mediapipe.tasks.python.vision.core.vision_task_running_mode import VisionTaskRunningMode  # noqa: PLC0415

            data = self._model_path.read_bytes()
            # 로드 직전 다시 검증(검사 후 파일 교체 방지)
            if hashlib.sha256(data).hexdigest() != self._expected_sha:
                self._state = (False, "MODEL_CHECKSUM_MISMATCH")
                raise AppError("ENGINE_UNAVAILABLE", status_code=422, retryable=False)
            options = PoseLandmarkerOptions(
                base_options=BaseOptions(model_asset_buffer=data, delegate=BaseOptions.Delegate.CPU),
                running_mode=VisionTaskRunningMode.IMAGE,
                num_poses=1,
                min_pose_detection_confidence=0.5,
                min_pose_presence_confidence=0.5,
                min_tracking_confidence=0.5,
                output_segmentation_masks=False,
            )
            try:
                self._landmarker = PoseLandmarker.create_from_options(options)
            except OSError as exc:  # 네이티브 런타임 라이브러리 없음(예: libEGL) — 엔진 비활성으로 격리
                self._state = (False, "MEDIAPIPE_UNAVAILABLE")
                raise AppError("ENGINE_UNAVAILABLE", status_code=422, retryable=False) from exc
            return self._landmarker

    def close(self) -> None:
        with self._lock:
            if self._landmarker is not None:
                self._landmarker.close()
                self._landmarker = None

    # ── 수명주기 ──
    def validate_input(self, payload: object, file_bytes: bytes | None) -> _Validated:
        if payload is not None and getattr(payload, "points", None):
            raise EngineInputError("POSE_ESTIMATION does not accept synthetic points")
        if not file_bytes:
            raise EngineInputError("POSE_ESTIMATION requires an image input file")
        if not (file_bytes.startswith(_JPEG) or file_bytes.startswith(_PNG)):
            raise EngineInputError("input file must be JPEG or PNG")
        return _Validated(image_bytes=file_bytes)

    def preprocess(self, validated: _Validated) -> Any:
        import cv2  # noqa: PLC0415 - mediapipe 의존성(opencv-contrib-python)
        import numpy as np  # noqa: PLC0415

        buf = np.frombuffer(validated.image_bytes, dtype=np.uint8)
        bgr = cv2.imdecode(buf, cv2.IMREAD_COLOR)
        if bgr is None:
            raise EngineInputError("image could not be decoded")
        h, w = bgr.shape[:2]
        if h * w > self._settings.max_pose_image_pixels:
            raise EngineInputError("image too large")
        return np.ascontiguousarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))

    def execute(self, processed: Any) -> _Raw:
        from mediapipe import Image, ImageFormat  # noqa: PLC0415

        landmarker = self._ensure_landmarker()
        image = Image(image_format=ImageFormat.SRGB, data=processed)
        t0 = time.perf_counter()
        result = landmarker.detect(image)
        inference_ms = (time.perf_counter() - t0) * 1000
        poses = list(result.pose_landmarks or [])
        worlds = list(result.pose_world_landmarks or [])
        return _Raw(
            width=int(processed.shape[1]),
            height=int(processed.shape[0]),
            landmarks=poses[0] if poses else None,
            world=worlds[0] if worlds else None,
            pose_count=len(poses),
            inference_ms=inference_ms,
        )

    def postprocess(self, raw: _Raw) -> EngineOutput:
        detected = min(raw.pose_count, 1)  # num_poses=1
        normalized = to_tuples(raw.landmarks) if detected else None
        world = to_tuples(raw.world) if detected else None
        if detected and normalized is None:
            # 검출됐는데 좌표가 33개·유한값이 아님 → 저장 가능한 결과가 아니다(값을 보정·대체하지 않음)
            raise AppError("AI_OUTPUT_VALIDATION_FAILED", status_code=422, retryable=False)
        flags = assess_quality(normalized, raw.pose_count, len(raw.landmarks) if raw.landmarks is not None else None)
        pose = {
            "inference_source": "SERVER_MODEL",
            "model_name": POSE_MODEL_NAME,
            "model_variant": self._variant,
            "model_file_version": POSE_MODEL_FILE_VERSION,
            "model_checksum": self._expected_sha,
            "sdk_version": self._sdk_version or "unknown",
            "frame_width": raw.width,
            "frame_height": raw.height,
            "detected_pose_count": detected,
            "normalized": normalized,
            "world": world,
            "quality_flags": flags,
            "inference_duration_ms": round(raw.inference_ms, 3),
        }
        metrics = [
            EngineMetric("POSE_LANDMARK_COUNT", float(len(normalized) if normalized else 0), "count"),
            EngineMetric("MODEL_INFERENCE_DURATION", round(raw.inference_ms, 3), "ms"),
        ]
        return EngineOutput(
            metrics=metrics,
            quality_flags=["AUTHORIZED_TEST_INPUT", "NOT_A_CLINICAL_RESULT", *flags],
            warnings=[],
            pose=pose,
        )
