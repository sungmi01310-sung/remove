"""Prompt 템플릿 레지스트리(버전·SHA-256 고정).

- 템플릿 파일 내용이 바뀌면 해시가 달라져 기동·테스트가 실패한다 → 내용 변경 시 새 버전 파일을 추가한다.
- 전사 문장은 데이터 구역(<transcript>) 안에만 넣는다. 구분자 위조를 막기 위해 문장의 '<' '>'는
  유사 문자(‹ ›)로 바꿔 렌더링하고, 근거 대조 시 같은 정규화를 적용한다(validation.normalize_for_match).
- Prompt에는 환자 이름·연락처 등 식별 정보가 들어가지 않는다(입력 계약에 해당 필드가 없음).
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from string import Template

from app.schemas.therapy_note import NoteSegmentIn

PROMPT_DIR = Path(__file__).with_name("prompts")
TEMPLATE_ID = "therapy-note-extraction"


@dataclass(frozen=True)
class PromptTemplate:
    template_id: str
    version: str
    filename: str
    sha256: str
    compact: bool = False  # True면 LLM은 문장 번호·종류·서술만 내고 나머지 칸은 app/llm/compact.py가 채운다

    def text(self) -> str:
        raw = (PROMPT_DIR / self.filename).read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        if digest != self.sha256:
            raise RuntimeError(f"prompt template {self.version} hash mismatch")
        return raw.decode("utf-8")

    def split(self) -> tuple[str, str]:
        body = self.text()
        system, user = body.split("### USER", 1)
        return system.replace("### SYSTEM", "", 1).strip(), user.strip()


PROMPTS: dict[str, PromptTemplate] = {
    "tn-extract-v1": PromptTemplate(
        template_id=TEMPLATE_ID,
        version="tn-extract-v1",
        filename="therapy_note_extraction_v1.txt",
        sha256="7bcf2c98acaa772612df6a4f79e3b300f4988352c4d2e6340435775a7e6ca350",
    ),
    "tn-extract-v2": PromptTemplate(
        template_id=TEMPLATE_ID,
        version="tn-extract-v2",
        filename="therapy_note_extraction_v2.txt",
        sha256="fe500fa08cff38fd863649630cbee2a2d9bed003d314d4ca19a2f90d3076c38e",
        compact=True,
    ),
}
DEFAULT_PROMPT_VERSION = "tn-extract-v2"

REPAIR_MESSAGE = (
    "직전 출력이 JSON 스키마 검증을 통과하지 못했습니다. 규칙과 스키마에 맞는 JSON 객체 하나만 다시 출력하세요. "
    "quote는 세그먼트 문장에서 글자 그대로 복사해야 합니다."
)


COMPACT_REPAIR_MESSAGE = (
    "직전 출력이 JSON 스키마 검증을 통과하지 못했습니다. s, c, t만 있는 JSON 객체 하나만 다시 출력하세요."
)


def get_prompt(version: str) -> PromptTemplate:
    p = PROMPTS.get(version)
    if p is None:
        raise KeyError(version)
    return p


def sanitize_segment_text(text: str) -> str:
    """제어 문자 제거 + 구분자 위조 방지. 의미 있는 글자는 바꾸지 않는다."""
    cleaned = "".join(ch if ch >= " " or ch == "\t" else " " for ch in text)
    return cleaned.replace("<", "‹").replace(">", "›")


def render_transcript(segments: list[NoteSegmentIn]) -> str:
    return "\n".join(
        f"[S{s.segment_index}][{s.speaker_label}] {sanitize_segment_text(s.text)}" for s in segments if s.text.strip()
    )


def render_messages(template: PromptTemplate, segments: list[NoteSegmentIn]) -> tuple[str, str]:
    system, user = template.split()
    rng = f"S{segments[0].segment_index}~S{segments[-1].segment_index}" if segments else "-"
    return system, Template(user).substitute(transcript=render_transcript(segments), segment_range=rng)
