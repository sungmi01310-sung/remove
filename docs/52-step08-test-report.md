# 52. STEP 08 테스트·검증 보고

검증일: 2026-12-29, 로컬 Windows 11(Node 24, PostgreSQL 18 테스트 DB `remove_test`, Microsoft Edge). Mock 테스트와 실제 모델 테스트를 구분해 적는다.

## 1. 결과 요약

| 영역 | 명령 | 결과 | 비고 |
|---|---|---|---|
| Shared types | `yarn test:shared` | 66 passed | 관절 계약·manifest 일치·AI 계약(PoseEstimationOutput fixture) |
| Frontend 단위 | `yarn workspace @remove/frontend test` | 113 passed (STEP 08: 32) | 좌표 변환·품질·스케줄러·수집기·업로더·카메라 훅(mock)·모델 로더(mock fetch)·동의 패널 |
| Frontend lint·typecheck·build | lint / typecheck / build | 통과 | production 빌드에서 classic Worker 동작 E2E로 확인 |
| Backend 단위 | `yarn workspace @remove/backend test` | 212 passed, 3 skipped(기존) | POSE_ESTIMATION 응답 검증 14건 추가 |
| Backend Pose 통합 | `test:pose` | 40 passed | 실제 PostgreSQL. 저장소는 **메모리 테스트 더블**(실제 S3 아님) |
| Backend 회귀 | rehab 76 / auth 94 / pipeline-db 44 / database 48 / e2e 15 | 전부 통과 | database 테스트의 테이블 수·최신 migration 기대값만 STEP 08 반영 |
| Prisma drift | `yarn db:drift` | No difference | migration 2개 추가(enum 값 / 테이블·CHECK·트리거) |
| Python | `pytest` | **180 passed** | 실제 MediaPipe 모델 테스트 2건 포함(공식 이미지 → 공식 기대 좌표 오차 < 0.03, 빈 화면 → NO_POSE). 작업 초반에는 mediapipe import가 애플리케이션 제어로 차단되어 skip(BLOCKED)이었으나 이후 재실행에서 로드되어 통과. CI는 skip 금지 설정 |
| Python lint | ruff check / format | 통과 | 계약 스키마 export --check 통과 |
| 브라우저 E2E(실제 모델) | `playwright test --project=pose --project=pose-nopose` | **6 passed, 2 skipped(BLOCKED)** | 05·06(좌표 저장)은 S3 저장소 필요 → CI `pose-e2e` 잡(RustFS) |
| Type-aware lint(backend) | `yarn lint` | BLOCKED(로컬) | tsgolint.exe 실행이 애플리케이션 제어로 차단. oxlint 기본 규칙은 통과, CI에서 실행 |

## 2. 브라우저 E2E 시나리오 (실제 MediaPipe 모델 + 가짜 카메라)

| # | 시나리오 | 결과 |
|---|---|---|
| 01 | 동의 전 카메라 버튼 비활성 · 버튼 클릭 전 `getUserMedia` 0회 · `audio:false` · C 없으면 기록 버튼 비활성 | 통과 |
| 02 | 실제 추론: 33개 관절, **공식 기대 좌표(pbtxt)와 최대 오차 < 0.03**(레터박스 변환), Web Worker 실행, Canvas에 실제로 그려짐, 미계산 지표 문구 없음 | 통과 |
| 03 | 모델 파일 손상(체크섬 불일치)·404 주입 → 오류 표시, 추적 상태·좌표 없음 | 통과 |
| 04 | AI 처리 동의 철회 → 카메라·추론 즉시 중지(live Track 0) | 통과 |
| 05 | 좌표 기록: 배치 전송·요청 수 < 프레임 수·본문에 이미지 없음·완료·서버 저장 프레임 일치·출처 CLIENT_MODEL | 로컬 BLOCKED(저장소 없음) → CI |
| 06 | 좌표 저장 동의 철회 → 기록 즉시 중단, 서버 CANCELLED(CONSENT_REVOKED) | 로컬 BLOCKED → CI |
| 07 | 치료사: 환자 동의 읽기 전용·버튼 없음 / ADMIN 좌표 API 403 | 통과 |
| + | 사람 없는 화면 → NO_POSE, 관절 그리지 않음 | 통과 |

## 3. Backend Pose 통합 테스트(40) 주요 항목

동의 3종 필요·SERVER_MODEL 지정 거부·미등록 체크섬 422·멱등 생성·동시 세션 제한·ADMIN 403·담당 치료사만·gzip 저장 + DB 메타(100kb 초과 배치 수용)·replayed/409 충돌·순서 위반·잘못된 배치 10종·최대 프레임·작성자만 전송·저장소 장애 503(메타 미생성, 재시도 가능)·CSRF·완료 조건·완료 후 배치 거부·취소 시 chunk 삭제·동의 철회 시 중단·임대 만료 → FAILED·DB 트리거·chunk 열람 감사·비담당 404·목록·비활성 Membership 차단 / 서버 진단 작업: Worker → server_pose_results 저장·미검출 null·계약 위반 미저장·권한(AI 호출은 스텁).

## 4. 차단(BLOCKED)·미검증 항목

- (해소) 로컬 Python mediapipe 실제 추론: 초반 차단 → 재실행에서 통과. CI 첫 실행은 Linux에 libEGL이 없어 실패 → 시스템 라이브러리 설치 단계 추가.
- 로컬 S3 저장소(Docker 엔진 사용 불가 — WSL 미설치) → CI `pose-e2e` 잡(RustFS). 백엔드 Pose 통합 테스트는 메모리 테스트 더블.
- CI 첫 실행(52500092946) 실패 3건과 조치: ① backend type-aware lint 경고(DTO 인스턴스 spread) → 명시적 필드 복사, ② Python 실제 모델 테스트 `libEGL.so.1` 없음 → apt 설치(Dockerfile 포함), ③ pose-e2e 05·06 → E2E 고정 시각에서 같은 시각의 철회·재동의 이력 중 철회 행을 상태로 표시하던 문제(동의 상태 조회가 ConsentPolicy와 다른 판단) → GRANTED 행 우선 + id 보조 정렬로 수정.
- CI 두 번째 실행(52502340777): AI Server 실제 모델 테스트 통과(Linux), pose-e2e 05(실제 RustFS 저장) 통과. 06 실패 → 기록 중 동의 패널 버튼을 비활성화해 **기록 중 철회가 불가능하던 버그** 발견 → 철회는 항상 가능하도록 수정.
- **CI 최종 실행 52503830140: 7개 잡 모두 성공.** pose-e2e(Chromium·가짜 카메라·실제 모델·RustFS) 8/8 통과(01~07 + 미검출, 05 실제 저장·06 기록 중 철회 포함), AI Server 실제 MediaPipe 모델 테스트 통과(skip 금지).
- 벤치마크 1개 조건(FULL·메인 스레드·GPU) 측정 실패.
