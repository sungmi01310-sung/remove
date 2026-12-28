# RE:MOVE AI Server (FastAPI)

내부 전용 AI 서버. 브라우저·외부에서 직접 호출하지 않고 **NestJS를 통해서만** 호출한다(docs/03).

## 현재 상태 (STEP 02 — development-bootstrap)

- 구현: 설정(pydantic-settings), JSON 로깅, Request ID, 공통 오류 응답, `GET /health/live`, `GET /health/ready`
- **미구현**: MediaPipe·PyTorch·Whisper·RAG·LangGraph — 어떤 모델도 로드하지 않으며 `modelsInitialized=false`로 보고한다.

## 구조

```
app/
├── main.py            # create_app(), lifespan, 미들웨어·예외 처리 등록
├── api/v1/health.py   # /health/live, /health/ready
├── core/              # config.py · logging.py · exceptions.py · middleware.py
├── schemas/health.py  # Pydantic 응답 모델
├── services/          # (예정) 비즈니스 서비스 계층
├── vision/ posture/ motion/ gait/   # STEP 08~12
├── speech/            # STEP 14
├── rag/ agents/       # STEP 16~17
└── models/            # STEP 11 (학습 모델 로딩·추론, 아티팩트는 Git 제외)
training/  evaluation/  tests/
```

## 실행

Python **3.11** 필요. 자세한 내용은 [docs/12-development-environment.md](../../docs/12-development-environment.md).

```powershell
# Windows PowerShell (apps/ai-server)
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r requirements-dev.txt
cd ..\..; yarn dev:ai      # http://127.0.0.1:8000/docs
yarn test:ai
```

## 의존성 관리

- `requirements.in` / `requirements-dev.in`: 직접 의존성
- `requirements.txt` / `requirements-dev.txt`: Python 3.11 전 플랫폼 잠금 파일(전이 의존성 포함, 버전 고정)
- 재생성: `uv pip compile requirements.in -o requirements.txt --python-version 3.11 --universal`
