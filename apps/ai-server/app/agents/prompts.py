"""Agent Prompt 레지스트리(버전·SHA-256 고정). LLM을 실제로 부르는 Node에만 Prompt가 있다."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

PROMPT_DIR = Path(__file__).with_name("prompts")


@dataclass(frozen=True)
class AgentPrompt:
    version: str
    filename: str
    sha256: str

    def messages(self, **values: str) -> list[dict[str, str]]:
        raw = (PROMPT_DIR / self.filename).read_bytes()
        if hashlib.sha256(raw).hexdigest() != self.sha256:
            raise RuntimeError(f"prompt template {self.version} hash mismatch")
        system, user = raw.decode("utf-8").split("### USER", 1)
        out = []
        for role, text in (("system", system.replace("### SYSTEM", "", 1)), ("user", user)):
            # 한 번만 훑어 바꾼다: 넣은 값 안의 {이름}을 다시 바꾸지 않는다
            parts, rest = [], text
            while rest:
                hits = [(rest.find("{" + k + "}"), k) for k in values if "{" + k + "}" in rest]
                if not hits:
                    parts.append(rest)
                    break
                pos, key = min(hits)
                parts += [rest[:pos], values[key]]
                rest = rest[pos + len(key) + 2 :]
            out.append({"role": role, "content": "".join(parts).strip()})
        return out


AGENT_PROMPTS: dict[str, AgentPrompt] = {
    p.version: p
    for p in (
        AgentPrompt(
            "supervisor-v1", "supervisor_v1.txt", "e296d2d94c4e2c9c070c071247357c27563bba7d331ad5ee515f0d408b34a677"
        ),
        AgentPrompt(
            "report-synthesis-v1",
            "report_synthesis_v1.txt",
            "5c4aea748f780e1f3d86084202ca4950f4cd74192a50d7263330b463a8a5b99a",
        ),
        AgentPrompt(
            "report-repair-v1",
            "report_repair_v1.txt",
            "a4854f08919c6d5bce465156d24cc328cec7204dc8a75cd2ddb933450e0a916b",
        ),
    )
}
REPAIR_JSON = "직전 출력이 JSON 형식 검증을 통과하지 못했습니다. 규칙과 형식에 맞는 JSON 객체 하나만 다시 출력하세요."
