"""문서 Parser를 별도 프로세스에서 실행한다(시간·메모리 상한).

악의적이거나 손상된 문서가 Parser를 멈추게 하거나 메모리를 채워도 AI 서버 본체는 영향을 받지 않는다.
자식 프로세스는 환경 변수를 물려받지 않으므로 서비스 Token·저장소 키를 볼 수 없다.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

from app.rag.errors import DocumentRejected, RagUnavailable
from app.rag.parsers.base import DocumentParser, ParsedDocument, ParserLimits
from app.rag.parsers.markdown import MarkdownParser
from app.rag.parsers.pdf import PdfParser
from app.rag.parsers.text import PlainTextParser

PARSERS: dict[str, type[DocumentParser]] = {"PDF": PdfParser, "MARKDOWN": MarkdownParser, "TXT": PlainTextParser}
_APP_ROOT = Path(__file__).resolve().parents[3]
_ENV_KEEP = ("PATH", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "VIRTUAL_ENV")


def parse_document(source_format: str, data: bytes, limits: ParserLimits) -> ParsedDocument:
    """같은 프로세스에서 바로 실행(테스트·자식 프로세스 내부용)."""
    return PARSERS[source_format]().parse(data, limits)


def parse_in_subprocess(
    source_format: str, data: bytes, limits: ParserLimits, timeout_s: float, max_rss_bytes: int
) -> ParsedDocument:
    import psutil

    if source_format not in PARSERS:
        raise DocumentRejected("DOCUMENT_FORMAT_UNSUPPORTED")
    env = {k: os.environ[k] for k in _ENV_KEEP if k in os.environ} | {"PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    proc = subprocess.Popen(  # noqa: S603 - 고정 명령, 사용자 입력은 stdin으로만 전달
        [
            sys.executable,
            "-m",
            "app.rag.parsers.sandbox",
            source_format,
            str(limits.max_pages),
            str(limits.max_characters),
        ],
        cwd=_APP_ROOT,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    killed: list[str] = []
    done = threading.Event()

    def watch() -> None:
        deadline = time.monotonic() + timeout_s
        ps = psutil.Process(proc.pid)
        while True:  # 기다리기 전에 먼저 확인한다. 간격이 길면 빨리 끝나는 처리가 제한을 피한다
            try:
                over = ps.memory_info().rss > max_rss_bytes
            except psutil.Error:
                return
            if over or time.monotonic() >= deadline:
                killed.append("PARSER_MEMORY_LIMIT" if over else "PARSER_TIMEOUT")
                proc.kill()
                return
            if done.wait(0.01):
                return

    t = threading.Thread(target=watch, daemon=True)
    t.start()
    try:
        out, _ = proc.communicate(data)
    finally:
        done.set()
        t.join()
    if killed:
        raise DocumentRejected(killed[0])
    try:
        result = json.loads(out)
    except ValueError as exc:
        raise RagUnavailable("PARSER_PROCESS_FAILED") from exc
    if "error" in result:
        raise DocumentRejected(str(result["error"]))
    return ParsedDocument.from_json(result["document"])


def _child() -> int:
    fmt, pages, chars = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    try:
        doc = parse_document(fmt, sys.stdin.buffer.read(), ParserLimits(pages, chars))
        payload = {"document": doc.to_json()}
    except DocumentRejected as exc:
        payload = {"error": exc.code}
    except MemoryError:
        payload = {"error": "PARSER_MEMORY_LIMIT"}
    except Exception:  # noqa: BLE001 - Parser 내부 예외를 문서 오류로 바꾼다(내용은 남기지 않음)
        payload = {"error": "PARSER_FAILED"}
    sys.stdout.buffer.write(json.dumps(payload, ensure_ascii=False).encode("utf-8", "surrogatepass"))
    return 0


if __name__ == "__main__":
    raise SystemExit(_child())
