"""RAG Prompt 레지스트리(버전·SHA-256 고정). 내용이 바뀌면 새 버전 파일을 추가한다."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from langchain_core.prompts import ChatPromptTemplate

PROMPT_DIR = Path(__file__).resolve().parents[1] / "prompts"


@dataclass(frozen=True)
class RagPrompt:
    version: str
    filename: str
    sha256: str

    def split(self) -> tuple[str, str]:
        raw = (PROMPT_DIR / self.filename).read_bytes()
        if hashlib.sha256(raw).hexdigest() != self.sha256:
            raise RuntimeError(f"prompt template {self.version} hash mismatch")
        system, user = raw.decode("utf-8").split("### USER", 1)
        return system.replace("### SYSTEM", "", 1).strip(), user.strip()

    def template(self) -> ChatPromptTemplate:
        system, user = self.split()
        return ChatPromptTemplate.from_messages([("system", system), ("human", user)])


RAG_PROMPTS: dict[str, RagPrompt] = {
    "rag-answer-v1": RagPrompt(
        "rag-answer-v1", "rag_answer_v1.txt", "5fbacbf0ec0a9c1c80d1e988bf64b6bcc4ad5a85731de2dd8195e386dc596174"
    ),
}
DEFAULT_RAG_PROMPT = "rag-answer-v1"

REPAIR = "직전 출력이 JSON 형식 검증을 통과하지 못했습니다. 규칙과 형식에 맞는 JSON 객체 하나만 다시 출력하세요."
