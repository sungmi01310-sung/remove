"""AI Copilot 내부 API(NestJS Worker 전용, Bearer 내부 서비스 Token 필수). Graph는 app.agents, 실행은 AgentService."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.core.security import require_internal_service
from app.schemas.agent import (
    AgentExecuteRequest,
    AgentExecuteResponse,
    AgentStatusResponse,
    AgentThreadsDeleteRequest,
    AgentThreadsDeleteResponse,
)

router = APIRouter(prefix="/internal/v1/agent", tags=["agent"], dependencies=[Depends(require_internal_service)])


@router.post("/execute", response_model=AgentExecuteResponse)
async def execute(payload: AgentExecuteRequest, request: Request) -> AgentExecuteResponse:
    return await request.app.state.agent.execute(payload)


@router.post("/threads/delete", response_model=AgentThreadsDeleteResponse)
async def delete_threads(payload: AgentThreadsDeleteRequest, request: Request) -> AgentThreadsDeleteResponse:
    return await request.app.state.agent.delete_threads([str(t) for t in payload.thread_ids])


@router.get("/status", response_model=AgentStatusResponse)
async def status(request: Request) -> AgentStatusResponse:
    return await request.app.state.agent.status_detail()
