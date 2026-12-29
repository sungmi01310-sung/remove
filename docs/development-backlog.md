# 개발 Backlog (STEP 06.5 기준)

우선순위: P2(중간) · P3(낮음) · 환경(BLOCKED 해소) · 연기(로드맵 단계). P0·P1은 STEP 06.5에서 모두 수정했다([step06-5-integration-audit](step06-5-integration-audit.md)).

## 환경 (사용자 조치 필요)

| ID | 항목 | 조치 | 관련 |
|---|---|---|---|
| ENV-1 | Redis 미설치 | Docker 또는 Memurai/WSL Redis 설치 → `REDIS_TEST_URL` 지정해 Redis 저장소 테스트 3건 실행, `RATE_LIMIT_STORE=redis` 실행 확인 | STEP 05 요청 제한, STEP 07 BullMQ |
| ENV-2 | Docker·WSL 미설치 | Docker Desktop(WSL2) 설치 → `docker compose up -d --build`, 컨테이너 헬스·재시작 후 데이터 유지 확인 | 배포 준비 |
| ENV-3 | uvicorn·tsgolint 실행 차단(Windows 애플리케이션 제어) | Docker로 AI 서버 실행하거나 정책 예외 검토(보안 판단은 사용자) | STEP 07, lint |

## P2

| ID | 항목 | 내용 | 제안 |
|---|---|---|---|
| P2-1 | E2E CI 미포함 | Playwright가 로컬에서만 실행 | CI에 PostgreSQL 서비스 + 빌드 + `playwright install --with-deps chromium` 작업 추가 |
| P2-2 | STEP 06 쓰기 API 요청 제한 | 인증 라우트만 제한 | 환자 쓰기(세션·자기보고) 사용자별 버킷 추가 |
| P2-3 | 요청당 인증 쿼리 약 10개 | 매 요청 세션·사용자·Membership·기관 재검증 | 단일 조인 쿼리로 통합(보안 정책 유지), 측정 후 비교 |
| P2-4 | 운동 콘텐츠 DRAFT OCC 없음 | 동시 편집 시 마지막 저장 우선 | `ExerciseTemplate`에 revision 추가(마이그레이션) |
| P2-5 | 치료사 비활성화 시 담당 관계 유지 | 접근은 차단되나 배정 통계에 포함 | 비활성화 시 담당 자동 종료 여부 정책 결정(데이터 변경이므로 확인 필요) |
| P2-6 | `GET /patients/me/rehab-plans` 계획별 개별 조회 | 최대 20건 × 소수 쿼리 | 한 번에 조회 후 매핑 |
| P2-7 | 대량 이관 후 통계 | 대량 적재 직후 실행 계획 악화(146ms → ANALYZE 9ms) | 이관 Runbook에 `ANALYZE` 포함 |
| P2-8 | 동시 접속 부하 테스트 없음 | 순차 호출 측정만 | k6 등으로 동시성 측정(운영 유사 환경) |

## P3

| ID | 항목 | 제안 |
|---|---|---|
| P3-1 | 환자용 동의 화면 | `/patient/settings`에 기능별 동의·철회 UI(API 존재) |
| P3-2 | 템플릿 생성·수정 화면 | 프로그램 작성 화면 재사용 |
| P3-3 | 프로그램 상세에서 요일·항목 세부 편집 UI | 현재 기간·목표값 편집 + API |
| P3-4 | 타임라인 커서 | 같은 시각 이벤트 경계에서 누락 가능 → (occurredAt, id) 복합 커서 |
| P3-5 | 주 담당 치료사 개념 | 필요 시 부분 유니크로 추가 |
| P3-6 | 운동 미디어 | 저작권 확인 미디어 업로드(Object Storage) |
| P3-7 | 시연 모드 코드 정리 | 실제 기능이 대체한 시연 화면(일정·기록)은 시연 모드 유지 여부 재검토 |

## 연기(로드맵)

STEP 07 FastAPI 작업 API·서비스 간 인증·BullMQ / 08~10 Pose·자세·운동 분석 / 11 동작 분류 / 12 보행 / 13 Socket.IO / 14 Whisper / 15 LLM 일지 / 16 RAG / 17 LangGraph / 18 대시보드·일정·알림 / 19 리포트·PDF / 20 AI 평가 / 21 보안 / 22 배포.
