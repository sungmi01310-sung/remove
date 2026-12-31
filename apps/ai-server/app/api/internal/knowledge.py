"""Knowledge AI 내부 API(NestJS 전용, Bearer 내부 서비스 Token 필수). 알고리즘은 app.rag, 실행은 KnowledgeService."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.core.security import require_internal_service
from app.schemas.knowledge import (
    KnowledgeAnswerRequest,
    KnowledgeAnswerResponse,
    KnowledgeEmbeddingRequest,
    KnowledgeEmbeddingResponse,
    KnowledgeModelsResponse,
    KnowledgeProcessRequest,
    KnowledgeProcessResponse,
    KnowledgeRankRequest,
    KnowledgeRankResponse,
)

router = APIRouter(
    prefix="/internal/v1/knowledge", tags=["knowledge"], dependencies=[Depends(require_internal_service)]
)


@router.get("/models", response_model=KnowledgeModelsResponse)
async def models(request: Request) -> KnowledgeModelsResponse:
    return await request.app.state.knowledge.models()


@router.post("/documents/process", response_model=KnowledgeProcessResponse)
async def process(payload: KnowledgeProcessRequest, request: Request) -> KnowledgeProcessResponse:
    return await request.app.state.knowledge.process(payload)


@router.post("/embeddings", response_model=KnowledgeEmbeddingResponse)
async def embeddings(payload: KnowledgeEmbeddingRequest, request: Request) -> KnowledgeEmbeddingResponse:
    return await request.app.state.knowledge.embed(payload)


@router.post("/rank", response_model=KnowledgeRankResponse)
async def rank(payload: KnowledgeRankRequest, request: Request) -> KnowledgeRankResponse:
    return await request.app.state.knowledge.rank(payload)


@router.post("/answers", response_model=KnowledgeAnswerResponse)
async def answers(payload: KnowledgeAnswerRequest, request: Request) -> KnowledgeAnswerResponse:
    return await request.app.state.knowledge.answer(payload)
