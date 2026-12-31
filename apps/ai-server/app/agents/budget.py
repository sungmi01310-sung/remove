"""실행 한도. 넘으면 AGENT_BUDGET_EXCEEDED로 끝낸다(자동으로 늘리지 않음)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class AgentBudget:
    max_node_executions: int = 25
    max_tool_calls: int = 12
    max_llm_calls: int = 4
    max_schema_retries: int = 1
    max_repairs: int = 1
    max_parallel: int = 3
    max_draft_versions: int = 5
    # LLM에 넣는 기록 원문 상한(글자). 넘는 근거는 빼고 뺐다고 표시한다
    max_context_chars: int = 3600
    max_llm_evidence: int = 28
    max_output_tokens: int = 900
    planner_output_tokens: int = 320


DEFAULT_BUDGET = AgentBudget()
