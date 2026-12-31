# RE:MOVE STEP 15 개발 결과 — LLM 기반 AI 치료 일지 초안

> 49개 섹션의 이름은 인수인계 문서에 없어, 문서 114의 형식과 STEP 15 범위를 바탕으로 정했다.

## 1. 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

핵심 기능, 실제 로컬 LLM 추론, 합성 데이터 평가, 실제 LLM 브라우저 E2E를 확인했다. 다음은 검증하지 않았다.
- 실제 상담 데이터, 재활 전문가의 독립 평가, 임상 검증
- 실제 길이의 상담, 여러 사용자, GPU
- CI에서의 실제 LLM 추론(CI는 Mock으로 경로만 검증)

## 2. Git Branch와 CI 상태

작업 브랜치는 `step15`다. main Push·Merge와 Force Push는 하지 않았다. `ci.yml`의 실행 브랜치에 `step15`가 빠져 있어 추가했다. CI 결과는 §41에 적는다.

## 3. 구현한 기능

- 확정 전사본 → 로컬 LLM 사실 추출 → 서버 검증 → SOAP 초안
- 근거 확인, 편집(Revision), 확정, 반려
- 모델·Prompt 고정, 동의, 권한, 감사 기록, 전용 Queue

## 4. 구현하지 않은 것

진단, 예후, 처방, 치료 계획 변경, 자동 확정, 외부 LLM API, 자동 Fallback, RAG(STEP 16), Agent(STEP 17)는 만들지 않았다.

## 5. 전체 아키텍처

NestJS → Outbox → BullMQ(`llm-generation`) → Worker → FastAPI → Ollama → 검증·저장 순서다. 문서 116.

## 6. LLM 모델

`qwen3-4b-instruct-q4km`이 기본이고 `qwen3-1.7b-q4km`은 비교용이다. 둘 다 사전 학습 모델이며 이 프로젝트에서 학습하지 않았다.

## 7. LLM Runtime

Ollama 0.40.26(이미지 digest 고정), CPU, `127.0.0.1:11435`에만 연다.

## 8. Model Registry

이번 PC에서 받은 두 모델의 digest와 크기가 manifest와 일치했다. 다르면 실행을 거부한다. 문서 117.

## 9. Provider 구조

`OllamaProvider`와 `MockProvider`만 있다. Mock은 production에서 쓸 수 없다.

## 10. Prompt

`tn-extract-v1`을 SHA-256으로 고정했다. 이번 평가 후에도 바꾸지 않았다. 문서 118.

## 11. 입력 계약

치료사가 확정한 전사본만 입력으로 쓴다. 입력 해시와 Revision을 생성 요청, 실행 직전, 저장 직전에 확인한다.

## 12. Structured Output

JSON Schema 제한, Pydantic, Backend 계약 검증의 3단계다. test에서 첫 시도 통과는 두 모델 모두 8/8이었다. 문서 119.

## 13. 사실 추출

14개 범주로 뽑고, 모든 사실에 원문 인용이 필요하다.

## 14. SOAP 조립

검증된 사실을 고정 규칙으로 배치한다. A에는 치료사가 말한 평가만 넣는다.

## 15. 기록 없음 처리

빠진 섹션은 `NOT_DOCUMENTED`, 말하지 않은 통증 점수는 `null`이다.

## 16. 근거 검증

인용이 원문에 글자 그대로 있어야 한다. test에서 유효 근거가 없는 후보는 4B 1/38, 1.7B 0/28이었고 제외되었다. 문서 120.

## 17. 중요 사실 검증

좌우, 부정, 숫자, 통증 점수, 신체 부위를 원문과 대조한다. 검증 후 4B에 부정 오류 1건, 통증 점수 누락 1건이 남았다.

## 18. Unsupported Claim

4B는 T07에서 추론성 후보 6건을 냈고 모두 제외되었다. 그러나 §44의 의미 오류는 통과했다.

## 19. 모순 탐지

부정이 엇갈리는 진술은 확인 필요로 표시한다. dev D02에서 치료사의 질문과 환자의 답이 함께 표시된 사례를 확인했다.

## 20. Prompt Injection

2건(영어·한국어) 모두 의심 표시가 붙었고 초안에 지시 내용이 들어가지 않았다. 사례가 적어 안전성을 보장하지 않는다. 문서 122 §7.

## 21. 의료 안전

결과는 항상 `PENDING_REVIEW`다. 원문에 없는 의료 판단 표현은 제외한다. 문서 121.

## 22. 치료사 검토

담당 치료사만 편집·확정·반려할 수 있다. 근거 확인 체크가 없으면 확정할 수 없다.

## 23. Revision

모든 편집을 불변 이력으로 남긴다. 고친 AI 문장은 "치료사 작성"이 되고 근거 연결이 풀린다.

## 24. 동의

`AI_THERAPY_NOTE_GENERATION`을 요청, 실행 직전, 저장 직전에 확인한다.

## 25. 권한

비담당 치료사, 환자, 다른 기관은 404다.

## 26. 개인정보

Prompt에는 번호, 화자, 문장만 넣는다. 로그·Metric·감사 기록에 상담 원문, 일지, Prompt를 남기지 않는다. 평가와 화면은 합성 데이터만 썼다.

## 27. FastAPI

`TherapyNoteEngine`이 기존 내부 실행 API를 쓴다. LLM 동시 실행 기본값은 1이다.

## 28. NestJS와 BullMQ

LLM Queue를 STT·기본 분석과 분리했다. 상담당 진행 중인 생성은 1건이다.

## 29. 데이터베이스

Migration 3개를 새 로컬 DB와 테스트 DB에 적용했고 drift가 없었다. 기존 데이터를 지우거나 Reset하지 않았다.

## 30. API

7개다: 생성, 목록, 상세, Revision 조회, 편집, 확정, 반려.

## 31. Frontend

상담 화면의 SOAP 패널에서 근거 이동, 확인 필요, 제외 후보, 생성 정보, 편집, 확정을 처리한다.

## 32. 평가 데이터셋

합성 상담 dev 8건, test 8건이다. 정답은 모델 출력에서 가져오지 않았다.

## 33. LLM 평가 결과

test 8건, 서버 검증 후 결과다. 문서 122.

| 시스템 | Loose P / R / F1 | Strict F1 |
|---|---|---:|
| **Qwen3 4B** | 0.783 / 0.643 / **0.706** | **0.628** |
| Qwen3 1.7B | 1.000 / 0.286 / 0.444 | 0.389 |
| 규칙 Baseline(LLM 아님) | 1.000 / 0.464 / 0.634 | 0.537 |

![사실 추출 품질](assets/step15/evaluation-fact-quality.svg)

## 34. 모델 비교

1.7B는 약 3배 빠르지만 좌우 오류가 11건(검증 전)이라 대부분 제외되었다. 규칙 Baseline보다 F1이 낮아 기본 모델로 쓰지 않는다.

## 35. 성능

| 항목 | 4B | 1.7B |
|---|---:|---:|
| 케이스당 중앙값 | 72.7초 | 23.7초 |
| 출력 속도 | 8.4 tok/s | 17.9 tok/s |
| 최대 메모리 | 5.53 GiB | 4.23 GiB |

문서 123.

## 36. 동시 처리

보행 분석 p95가 92.7 → 95.2 ms였다(1회 측정). STT와의 동시 실행은 측정하지 않았다.

## 37. 단위·통합 테스트

2026-12-31, 개발 PC에서 실행했다.

| 영역 | 결과 |
|---|---|
| Python pytest | 609 passed, 1 skipped(MP3 인코더 없음) |
| ruff check·format, 일지 Fixture, 계약 스키마 | 통과 |
| Backend typecheck·lint | 통과(typecheck는 수정 후) |
| Backend 단위(실제 Redis 포함) | 263 passed |
| database / auth / rehab | 48 / 94 / 76 passed |
| consultation | 24 passed(일지 11 포함) |
| pipeline-db / pose | 44 / 107 passed |
| Frontend typecheck·lint·test | 통과(typecheck는 수정 후), 157 passed |
| shared-types | 278 passed |

실시간 분석(`test:live`, `test:live-load`)은 로컬에서 실행하지 않았고 CI에서 통과했다.

## 38. 파이프라인 E2E(Mock LLM)

실제 PostgreSQL, Redis, FastAPI, RustFS, Whisper tiny로 40/40 통과했다. 일지 09번을 포함한다. **Mock 결과이며 LLM 품질을 뜻하지 않는다.**

## 39. 실제 LLM 브라우저 E2E

`apps/frontend/e2e/therapy-note.spec.ts`를 새로 만들어 통과했다(1/1).
- 경로: 녹음(생성 음성) → Whisper → 합성 문장으로 교정·확정 → **실제 4B 추론** → 근거 → 편집 → 확정
- 버튼을 누른 뒤 초안이 보이기까지 66.0초
- CI에는 모델이 없어 실행하지 않는다.

## 40. 화면

| 화면 | 파일 |
|---|---|
| SOAP 초안 | [step15-01](assets/step15/screenshots/step15-01-soap-draft.png) |
| 근거 이동 | [step15-02](assets/step15/screenshots/step15-02-evidence.png) |
| 검토 | [step15-03](assets/step15/screenshots/step15-03-review.png) |
| 확정 | [step15-04](assets/step15/screenshots/step15-04-approved.png) |

모두 합성 상담과 실제 4B 출력이다. O 섹션의 "치료사 작성" 문장은 테스트가 입력했다.

## 41. GitHub Actions

| 실행 | 커밋 | 결과 |
|---|---|---|
| [1차](https://github.com/sungmi01310-sung/remove/actions/runs/52906286038) | `bacb3da` | 8개 작업 중 7개 통과, Pose Browser E2E 실패 |
| [2차](https://github.com/sungmi01310-sung/remove/actions/runs/52907894288) | `93587af` | **8개 작업 모두 통과** |

- 통과한 작업: Backend, Frontend, Shared types, AI Server, AI Pipeline E2E, Live Realtime(`test:live`·부하 측정 포함), Pose Browser E2E, Docker.
- 1차 실패의 원인과 수정은 §42의 6번에 적었다.
- CI의 일지 경로는 Mock LLM이다. 실제 LLM 추론은 CI에서 검증하지 않는다.
- 이 표는 코드 커밋의 결과다. 표를 적은 문서 커밋의 CI는 GitHub Actions에서 확인한다.

## 42. 발견한 문제와 해결

1. **typecheck 실패 3건**: 인수인계에는 통과로 적혀 있었지만 테스트 코드에 타입 오류가 있었다. 그중 하나는 Mock 확정 차단 테스트에서 승인자 ID가 빠지는 오타였다. 모두 고쳤다.
2. **Token 0 기록**: 평가 스크립트가 보고되지 않은 Token을 0으로 적었다. `null`로 바꿨다.
3. **CI 미실행 설정**: `step15` 푸시로는 CI가 돌지 않는 상태였다.
4. **STEP 11 파이프라인 일시 실패**: 전체 pytest와 동시에 돌린 첫 실행에서 3건이 실패했다. 첫 요청이 약 3.1초 걸려, PyTorch 첫 적재가 3초 제한을 넘긴 것으로 추정한다. 부하 없이 다시 실행해 40/40 통과했다. 코드는 고치지 않았다.
5. **Windows pip 설치 실패**: requirements의 한글 주석을 cp949로 읽어 실패했다. `PYTHONUTF8=1`로 해결했다.
6. **CI Pose Browser E2E 실패**: 상담 E2E(14b)는 화면에 "진단·처방" 표현이 없는지 검사한다. STEP 15 일지 패널의 고지 문구("진단·처방·치료 계획을 만들지 않으며")가 여기에 걸렸다. 이 고지 문장만 검사에서 제외했다. CI 상세 로그는 로그인이 필요해 보지 못했고, 코드 대조로 원인을 찾았다. 수정 후 로컬과 CI에서 통과했다.
7. **STEP 11 화면 E2E 일시 실패(로컬)**: CI와 같은 브라우저 테스트 17개를 로컬에서 돌렸을 때 운동 분류(10번) 1개가 실패했다. AI 서버를 켠 뒤 첫 분류 모델 조회가 4.7초 걸려 Backend의 3초 제한을 넘겼다. 이후 조회는 약 0.02초였고 단독 재실행은 통과했다. 코드는 고치지 않았다(§44).

## 43. 생성·수정 파일

이번 작업분이다. 앞선 구현은 문서 115의 산출물 지도를 본다.
- 신규: 평가 결과 4개, `scripts/llm_resource.py`(AI 서버), `scripts/step15_plots.py`, `e2e/therapy-note.spec.ts`, 문서 122~124, 그래프 4개, 화면 4개, 측정 JSON 3개
- 수정: `evaluate_therapy_note.py`, `playwright.config.ts`, 일지 테스트 2개, `e2e/consultation.spec.ts`, `ci.yml`, README, 모델 카드, 인수인계 문서

## 44. 알려진 제한사항

- **지시를 수행 기록으로 바꾸는 오류**가 확인 필요 표시 없이 통과했다(test 3건). → 이후 서버 검증으로 막았다([문서 125](125-instruction-vs-performed-fix.md)). 제외된 지시가 P 섹션으로 옮겨지지는 않는다.
- 맞는 사실이 신체 부위·좌우 필드 때문에 제외된다. 화면 E2E에서도 스쿼트와 다음 일정이 빠졌다.
- 이때 화면은 해당 섹션을 "상담 원문에서 확인되지 않았습니다"라고 표시한다. **실제로는 원문에 있고 검증에서 제외된 것**이라 오해할 수 있다. 제외 후보 목록은 접혀 있다. → 이후 빈 이유를 구분하는 문구로 고쳤다(문서 125 §6).
- 잡담이 초안에 들어갈 수 있다(dev D06 3건).
- 화자 미확인 대화(T08)에서는 초안에 남은 사실이 없었다.
- AI 서버를 켠 직후 첫 분류 모델 조회가 3초 제한을 넘으면 운동 분류 요청 화면이 오류가 날 수 있다(STEP 11, 로컬에서 확인).
- 4B는 메모리 여유가 부족하면 매우 느려진다.

## 45. STEP 16·17 준비

문서 116의 확장 항목만 정리했다. 구현하지 않았다.

## 46. 직접 실행 방법

```bash
corepack yarn install && corepack yarn build:shared && corepack yarn db:generate && corepack yarn db:migrate:deploy
docker compose -f docker-compose.yml -f docker-compose.dev-ports.yml --profile llm up -d ollama postgres redis object-storage
docker exec remove-ollama ollama pull qwen3:4b-instruct
```

- 호스트에서 Ollama에 접속하려면 `docker-compose.dev-ports.yml`을 함께 지정해야 한다.
- 일지 기능은 기본으로 꺼져 있다. `NOTE_GENERATION_ENABLED=true`(backend)와 `AI_LLM_ENABLED=true`(AI 서버)를 설정한다.
- 실제 LLM E2E는 API·Worker·AI 서버·저장소를 준비하고 `E2E_REAL_LLM=1`로 `--project=therapy-note`를 실행한다.

## 47. 포트폴리오 설명 포인트

- 외부 API 없이 로컬 LLM을 쓰고 모델·Prompt를 해시로 고정했다.
- LLM은 사실 후보만 내고, 서버가 원문과 대조해 조립한다.
- LLM, 작은 모델, 규칙 Baseline을 같은 데이터로 비교하고 실패 사례까지 공개했다.
- 치료사 확정 없이는 기록이 되지 않는다.

임상 검증을 마친 시스템이라고 설명하지 않는다.

## 48. 다음 개선 제안

문서 122 §10의 네 가지와 §44의 화면 문구 수정이다. Prompt나 검증 규칙을 바꾸면 새 test로 다시 평가한다.

## 49. 최종 판정

**COMPLETED_PARTIALLY_VERIFIED** — 실제 LLM 추론과 합성 데이터 평가는 마쳤다. 독립 평가, 실제 상담, 임상 검증, 실제 길이·GPU 성능은 남아 있다. main Merge는 사용자 승인 후에만 한다.
