"""평가 실행 환경 기록(하드웨어·소프트웨어·Git). 측정값과 함께 저장해 다른 PC 결과와 섞어 비교하지 않게 한다."""

from __future__ import annotations

import importlib.metadata as md
import os
import platform
import subprocess
from functools import lru_cache
from pathlib import Path

AI_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = AI_ROOT.parents[1]
PACKAGES = (
    "numpy",
    "scipy",
    "scikit-learn",
    "torch",
    "onnxruntime",
    "onnx",
    "mediapipe",
    "faster-whisper",
    "ctranslate2",
    "sentence-transformers",
    "transformers",
    "langgraph",
)


def _git(*args: str) -> str | None:
    try:
        return subprocess.run(  # noqa: S603 - 고정 인자, 셸 미사용
            ["git", *args],  # noqa: S607
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
            cwd=REPO_ROOT,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def git_state() -> dict:
    """커밋과, 커밋되지 않은 변경이 있었는지(있으면 결과를 커밋만으로 재현할 수 없다)."""
    status = _git("status", "--porcelain", "--untracked-files=no", "--", "apps/ai-server")
    return {"gitCommit": _git("rev-parse", "HEAD"), "gitDirty": None if status is None else bool(status)}


def _cpu_name() -> str:
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as k:  # type: ignore[attr-defined]
            return str(winreg.QueryValueEx(k, "ProcessorNameString")[0]).strip()  # type: ignore[attr-defined]
    except (ImportError, OSError):
        pass
    try:
        for line in Path("/proc/cpuinfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("model name"):
                return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return platform.processor()


@lru_cache(maxsize=1)
def hardware() -> dict:
    try:
        import psutil

        ram, cores = round(psutil.virtual_memory().total / 2**30, 1), psutil.cpu_count(logical=False)
    except ImportError:
        ram, cores = None, None
    return {"cpu": _cpu_name(), "logicalCpus": os.cpu_count(), "physicalCores": cores, "ramGiB": ram, "gpu": None}


@lru_cache(maxsize=1)
def software() -> dict:
    out: dict = {"python": platform.python_version(), "platform": platform.platform()}
    for name in PACKAGES:
        try:
            out[name] = md.version(name)
        except md.PackageNotFoundError:
            out[name] = None
    return out
