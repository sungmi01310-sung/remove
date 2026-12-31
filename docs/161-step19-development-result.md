# RE:MOVE STEP 19 개발 결과 — 검토를 거친 PDF 리포트

## 1. 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

요구한 기능을 모두 구현했고 실제 PostgreSQL, Redis, RustFS, Worker, 브라우저로 PDF를 만들고 받아 확인했다. 다음은 확인하지 못했다.

- 실제 환자 기록과 실제 치료사의 문서 검토
- 의무기록 보존과 배포에 관한 법률 검토
- 운영 서버, 여러 대의 Worker, 오래 이어서 실행하는 경우
- 실제 종이 인쇄

## 2. Git과 STEP 18 상태

`step18`에서 `step19`를 갈라 작업했다. STEP 18 결과는 [156](156-step18-development-result.md)에 있다. STEP 18과 19는 아직 `main`에 합치지 않았다. Force Push는 하지 않았다.

## 3~9. 기능과 데이터

| 번호 | 항목 | 내용 |
|---|---|---|
| 3 | 구현 기능 | 만들기, 미리보기, 의견, 검토, PDF, 확인, 저장, 받기, 버전, 공개와 철회, 삭제, 운영 지표 |
| 4 | 구조 | 요청 → 권한 → 스냅샷 → 초안 → 검토 → 작업 → PDF → 확인 → 저장 → 받기([157](157-step19-report-architecture.md)) |
| 5 | 종류 | 8종 |
| 6 | STEP 18 재사용 | 집계 서비스가 만든 값을 그대로 쓴다. 화면 API 값과 같은지 시험한다 |
| 7 | 스냅샷 | 집계, 일지, 근거를 트랜잭션 하나에서 읽어 고정한다 |
| 8 | SHA-256 | 스냅샷, 내용, PDF 파일에 따로 둔다 |
| 9 | DB 변경 | 표 6개, 작업 열 1개, 불변·상태 트리거. 마이그레이션 2개, 기존 데이터는 그대로 |

## 10~16. PDF와 내용

| 번호 | 항목 | 내용 |
|---|---|---|
| 10 | 렌더러 | Playwright + Chromium([158](158-step19-pdf-rendering.md)). 다른 후보는 실행해 비교하지 않았다 |
| 11 | 틀 | 버전 1.0.0, A4, 머리말과 쪽 번호 |
| 12 | 글꼴 | Pretendard 1.3.9(OFL)를 문서에 넣는다 |
| 13 | 그래프 | 화면과 PDF가 같은 계산으로 SVG를 그린다. 빈 값은 선을 끊는다 |
| 14 | 배치 | 제목만 남지 않게 하고 표 머리글을 쪽마다 반복한다 |
| 15 | AI 요약 | 새로 만들지 않는다. 승인된 Copilot 정리만 표시와 함께 옮긴다 |
| 16 | 근거 확인 | 승인할 때, PDF를 만들 때, 받을 때 근거의 검토 상태와 내용을 다시 확인한다 |

## 17~28. 수명과 보안

| 번호 | 항목 | 내용 |
|---|---|---|
| 17 | 치료사 승인 | 확인 표시와 본 내용의 해시가 있어야 한다. 승인 없이는 DB도 막는다 |
| 18 | 버전 | 승인된 버전은 고칠 수 없고 새 버전을 만든다 |
| 19 | Queue | 전용 BullMQ 큐. 작업과 Outbox를 승인과 같은 트랜잭션에 넣는다 |
| 20 | PDF 생성 | Worker가 실제 브라우저로 만든다 |
| 21 | 유효성 | PDF를 다시 열어 모든 제목, 표 칸, 값이 읽히는지 본다 |
| 22 | 저장소 | 비공개 RustFS 버킷. 경로에 개인정보가 없다 |
| 23 | 받기 | 권한과 파일 해시를 확인하고 감사 기록을 남긴 뒤 보낸다 |
| 24 | 공개와 철회 | 치료사가 직접 한다. 철회하면 바로 막힌다 |
| 25 | 개인정보 | 이름과 환자 번호만 표지에 적는다. 관리자는 볼 수 없다([159](159-step19-security-api.md)) |
| 26 | 삭제 | 본문과 파일을 지우고 이력만 남긴다. 자동 삭제 기간은 정하지 않았다 |
| 27 | Idempotency | 만들기 요청, 작업, 파일이 각각 하나만 생긴다 |
| 28 | 장애 복구 | 저장소 중단, Worker 중단, 브라우저 실패, 시간 초과를 시험했다 |

## 29~31. API와 화면

API와 화면 목록은 [159](159-step19-security-api.md)에 있다. 관리자 화면(31)은 상태별 건수, 실패 원인, 생성 시간, 파일 크기만 보여 준다.

![완성된 리포트](assets/step19/screenshots/step19-04-ready-top.png)

## 32~41. 측정과 시험

| 번호 | 항목 | 결과 |
|---|---|---|
| 32 | 성능 | 5쪽 문서 만들기 p50 514ms, 승인부터 완료까지 p50 1.6초([160](160-step19-evaluation-benchmark.md)) |
| 33 | 크기와 쪽수 | 2쪽 91KB ~ 13쪽 1.03MB |
| 34 | 내용 정확성 | 숫자 63/63, 단위 63/63, 날짜 18/18, 건수 30/30, 출처 30/30 |
| 35 | 배치 | 10/10 |
| 36 | 단위 시험 | 백엔드 338 통과·10 건너뜀, 프론트엔드 204 통과, 공용 형식 355 통과 |
| 37 | 실제 인프라 통합 | 실제 PostgreSQL과 브라우저 40/40(수명 19, 보안 11, 복구 10). 저장소는 시험용 대역이다. 실제 Redis와 RustFS는 39번에서 쓴다 |
| 38 | 보안 | 37번의 11개. 권한, 동의 철회, HTML 삽입, 외부 요청, DB 직접 수정 |
| 39 | 브라우저 E2E | 8/8. 받은 PDF를 열어 내용과 해시를 확인한다 |
| 40 | 전체 회귀 | DB 48, 인증 94, 재활 76, 파이프라인 DB 44, 상담 24, 지식 56, Copilot 55, 실시간 30(6 건너뜀: Redis 전용), 자세 107, 통계 33 통과. 브라우저 데스크톱·모바일·인증·통계·리포트 41개 통과(1개는 "리포트는 개발 예정"이라는 옛 기대값을 바꾼 뒤 통과) |
| 41 | GitHub Actions | {{CI19}} |

## 42. 찾은 오류와 해결

| 문제 | 원인 | 해결 |
|---|---|---|
| PDF에서 표의 숫자를 복사하거나 검색할 수 없음 | 숫자 폭을 맞추는 글꼴 기능 | 그 기능을 빼고 시험을 추가 |
| 변화율이 +8.333333%로 표시됨 | 자릿수를 정하지 않음 | 소수 첫째 자리로 고정 |
| 거의 변하지 않는 값의 눈금이 -0.000으로 반복됨 | 눈금을 표시 자릿수보다 잘게 나눔 | 최소 간격을 정함 |
| 표 제목만 쪽 끝에 남음 | 쪽 나눔 규칙 부족 | 제목과 첫 행을 묶음 |
| Docker에서 브라우저가 뜨지 않음 | 기본 seccomp가 샌드박스용 네임스페이스를 막음 | 필요한 호출 3개만 허용. 샌드박스는 유지 |
| PC가 바쁠 때 통합 시험이 가끔 실패 | DB 시계가 PC보다 조금 늦어 방금 만든 이벤트를 아직 보낼 때가 아니라고 봄(추정). 실제 Worker는 1초마다 다시 확인한다 | 시험도 되풀이해 확인 |

## 43. 파일

`apps/backend/src/reports/`, 마이그레이션 2개, `packages/shared-types/src/report*.ts`, `apps/frontend/src/features/reports/`, 시험 `apps/backend/test/reports/`와 `apps/frontend/e2e/reports.spec.ts`, `infrastructure/worker/`, `apps/backend/Dockerfile`, 문서 157~161.

## 44. 샘플 PDF

실제 서비스 경로(만들기 → 승인 → Worker → 받기)로 만든 가상 기록이다.

[종합](assets/step19/sample-reports/remove-demo-comprehensive-report.pdf) · [자세](assets/step19/sample-reports/remove-demo-posture-report.pdf) · [운동 동작](assets/step19/sample-reports/remove-demo-motion-report.pdf) · [보행](assets/step19/sample-reports/remove-demo-gait-report.pdf) · [상담 기록](assets/step19/sample-reports/remove-demo-consultation-report.pdf)

## 45. 제한사항

- 전자서명, 병원 공식 문서, 법적 효력이 없다.
- 이미 받은 PDF는 공개를 거두거나 삭제해도 회수할 수 없다. PDF에 암호를 걸지 않는다.
- 보존 기간은 정하지 않았다.
- 만든 치료사가 혼자 승인할 수 있다.
- Worker 이미지가 1.93GB다. 사용자 네임스페이스를 막는 서버에서는 브라우저가 뜨지 않는다.
- 내용 정확성 평가는 지표 25개 중 7개를 직접 대조했다.

## 46. 실행 방법

```bash
corepack yarn install
corepack yarn db:migrate:deploy
corepack yarn dev:all                       # 웹, API, AI
corepack yarn dev:worker                    # PDF를 만드는 Worker(다른 터미널)
corepack yarn workspace @remove/backend test:reports
```

치료사로 로그인해 환자 상세의 "리포트"나 `/therapist/reports/create`에서 만든다. Edge나 Chrome이 설치돼 있어야 한다.

## 47. STEP 20에서 줄일 수 있는 것

Outbox 확인 간격(한 건 처리 시간의 절반 이상), Worker 이미지 크기, 문서마다 넣는 글꼴 크기, 동시 실행 2의 장시간 메모리. STEP 20은 시작하지 않았다.

## 48. 포트폴리오에서 말할 수 있는 점

- 승인한 내용과 PDF가 같다는 것을 해시, DB 트리거, PDF 재확인으로 보장한다.
- 만든 PDF를 다시 읽는 확인 단계가 눈으로는 보이지 않는 결함을 찾았다.
- 브라우저 샌드박스를 끄지 않고 컨테이너에서 PDF를 만든다.
- 정답을 제품 코드와 따로 계산해 PDF 표를 칸 단위로 대조했다.

## 49. 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED.** 이유는 1번과 같다.
