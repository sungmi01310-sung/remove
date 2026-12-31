# syntax=docker/dockerfile:1
# RE:MOVE AI server (FastAPI) — build context: apps/ai-server
#   docker build -t remove-ai-server apps/ai-server
# STEP 02: AI 모델·CUDA를 포함하지 않는다(CPU 전용, 모델 미탑재). STEP 08: mediapipe(CPU) 패키지 포함, 모델 파일은 마운트.

FROM python:3.11-slim-bookworm AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app

RUN useradd --create-home --uid 10001 appuser

# STEP 08: mediapipe → opencv-contrib-python 런타임 라이브러리(libGL·GLib). 모델 파일은 이미지에 넣지 않는다
# (scripts/setup-pose-models.mjs로 받아 AI_POSE_MODEL_DIR로 마운트).
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libegl1 libgles2 \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install -r requirements.txt

# STEP 16: 지식 검색(RAG)을 켤 때만 설치한다(--build-arg INSTALL_RAG=true). 모델 파일은 넣지 않고 /app/models/rag에 연결한다.
ARG INSTALL_RAG=false
COPY requirements-rag.txt ./
RUN if [ "$INSTALL_RAG" = "true" ]; then pip install -r requirements-rag.txt; fi

# STEP 17: AI Copilot(LangGraph)을 켤 때만 설치한다(--build-arg INSTALL_AGENT=true).
ARG INSTALL_AGENT=false
COPY requirements-agent.txt ./
RUN if [ "$INSTALL_AGENT" = "true" ]; then pip install -r requirements-agent.txt; fi

COPY app ./app

USER appuser
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=2).status==200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header"]
