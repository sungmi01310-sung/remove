"""STEP 17 AI Copilot — LangGraph 기반 재활 업무 지원 Agent."""

import os

# 외부 추적 SaaS로 기록이 나가지 않게 한다. 환경 변수에 켜져 있어도 이 서버에서는 끈다
for _k in ("LANGSMITH_TRACING", "LANGCHAIN_TRACING_V2", "LANGSMITH_TRACING_V2", "LANGCHAIN_TRACING"):
    os.environ[_k] = "false"
# Checkpoint 역직렬화는 기본 자료형만 허용한다(임의 클래스 복원 금지)
os.environ.setdefault("LANGGRAPH_STRICT_MSGPACK", "true")

GRAPH_VERSION = "1.0.0"
ENGINE_NAME = "rehabilitation-copilot"
