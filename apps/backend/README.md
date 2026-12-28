# RE:MOVE Backend (NestJS 12)

공개 API 진입점. 인증·권한·비즈니스 로직·AI 작업 오케스트레이션을 담당한다(docs/03).

## 현재 상태 (STEP 02)

- 구현: 환경변수 검증, JSON 로깅, Request ID, 공통 응답 봉투·오류 필터, 전역 ValidationPipe, CORS(명시 Origin), Swagger(`/api/docs`), Health(`/api/v1/health/live|ready|ai`), FastAPI 연동 클라이언트
- 미구현: 인증(STEP 05), Prisma·DB 스키마(STEP 03), 큐(STEP 07), Socket.IO(STEP 13)

## 명령 (저장소 루트에서)

```powershell
yarn dev:backend        # nest start --watch, http://localhost:4000
yarn test:backend       # Vitest unit + e2e
yarn lint:backend       # oxlint --type-aware
yarn build:backend
```

환경변수: `.env.example` 참고(필수: `FRONTEND_URL`, `AI_SERVER_URL`, `DATABASE_URL`, `REDIS_URL`). 상세는 [docs/12](../../docs/12-development-environment.md).
