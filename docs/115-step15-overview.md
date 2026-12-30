# 115. STEP 15 개요 — LLM 기반 AI 치료 일지 초안 & 구조화 임상 문서

## 목적

치료사가 **검토·확정한 상담 전사본(Reviewed Transcript)** 만 입력으로 써서 SOAP 형식 치료 일지 **초안**을 만든다. 생성은 우리 서버의 로컬 LLM(Ollama + Qwen3 4B Q4_K_M)이 하고, 흐름은 두 단계다.

1. **사실 추출(LLM)**: 모델은 JSON Schema로 강제된 "사실 후보" 목록만 돌려준다. 후보마다 근거 인용 `{segmentIndex, quote}`가 붙는다.
2. **검증·조립(서버, 결정적)**: 다음을 코드가 판정한다.
   - 근거 인용이 실제 세그먼트에 있는지
   - 좌우·부정·숫자·통증 점수·신체 부위가 근거와 맞는지
   - 원문에 없는 의학적 판단이 들어갔는지
   - 진술끼리 모순이 있는지, Prompt Injection 의심이 있는지

   통과한 사실만 고정 규칙으로 S/O/A/P에 배치한다. 문장을 새로 쓰는 단계에는 LLM을 쓰지 않는다.

결과는 언제나 `PENDING_REVIEW` 초안이다. 치료사가 근거를 확인하고 확정(APPROVED)해야 기록이 된다.

## 의료 안전 범위(구현하지 않은 것)

- 진단, 예후 예측, 처방, 치료 계획 변경, 위험도 등급, 자동 확정은 구현하지 않았다.
- A(평가) 섹션에는 **치료사가 상담 중 직접 말한 평가**(`THERAPIST_ASSESSMENT_STATED`)만 들어간다. 시스템이 만든 평가 문장은 응답 검증(Backend)에서도 거부한다.
- 원문에 없는 섹션은 `NOT_DOCUMENTED`("기록 없음 — 확인 필요")로 둔다. 통증 점수가 없으면 `null`로 둔다(0으로 바꾸지 않음).
- Mock Provider 결과는 확정할 수 없다(API 409와 DB CHECK 이중 차단). Mock 결과에는 모델 digest와 Token 수를 붙이지 않는다.

## 개인정보·비용 원칙

- 외부 LLM API를 쓰지 않는다. API Key도 없다.
  - 기본 설정상 Provider는 로컬 Ollama뿐이며, 로컬이 아닌 주소는 설정 검증에서 거부한다(`AI_LLM_ALLOW_EXTERNAL_ENDPOINT=false`).
  - 사용자 입력으로 LLM 주소를 바꿀 수 없다.
  - 장애가 나도 다른 Provider로 자동 전환하지 않는다.
- Prompt에는 세그먼트 번호, 화자 라벨, 검토된 문장만 넣는다. 이름, 연락처, 주민번호, 계정, Token은 넣지 않는다.
- 로그, Metric 라벨, 감사 기록, `analysis_results`에는 전사 원문, 일지 본문, Prompt를 남기지 않는다(코드·개수·시간만). 테스트로 확인한다(§문서 121).
- 목적별 동의 `AI_THERAPY_NOTE_GENERATION`을 신설했다. 생성 요청, Worker 실행 직전, 저장 직전에 모두 확인한다.
- 기능은 기본 비활성이다(`NOTE_GENERATION_ENABLED=false`, `AI_LLM_ENABLED=false`).

## STEP 16·17과의 경계

RAG(STEP 16)와 LangGraph Agent(STEP 17)는 구현하지 않았다. 확장 지점은 문서 116 §확장에 정리했다.

## 산출물 지도

| 영역 | 위치 |
|---|---|
| LLM 엔진 | `apps/ai-server/app/llm/` (providers, model_registry, prompts, budget, validation, soap, pipeline, rule_baseline), `app/engines/therapy_note.py` |
| 모델 허용 목록 | `apps/ai-server/app/llm/llm_model_manifest.json` |
| Prompt | `apps/ai-server/app/llm/prompts/therapy_note_extraction_v1.txt` (SHA-256 고정) |
| 계약 | `packages/shared-types/src/therapy-note.ts`, `contracts/fixtures/{valid,invalid}/therapy-note-*`, `contracts/fixtures/therapy-note-input-hash.json` |
| Backend | `apps/backend/src/therapy-notes/`, `src/worker/analysis.processor.ts`(NOTE_GENERATION), `src/integrations/ai/therapy-note.validator.ts` |
| DB | 마이그레이션 `20270106010000`, `…010100`, `…010200` |
| Frontend | `apps/frontend/src/features/consultations/therapy-note-panel.tsx` |
| 평가 | `apps/ai-server/evaluation/therapy_note/` (dataset_v1, results), `scripts/evaluate_therapy_note.py` |
| 인프라 | `docker-compose.yml` `ollama` 서비스(profile `llm`, 127.0.0.1:11435) |
