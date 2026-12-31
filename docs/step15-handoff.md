# STEP 15 인수인계(다른 PC에서 이어서 작업)

작성 시점: 2026-12-31 · 브랜치 `step15`(main `3723a37`에서 분기, main 미반영)

> **갱신(2026-12-31, 다른 PC)**: 아래 남은 작업을 진행했다. 최신 상태와 결과는 [문서 124](124-step15-development-result.md)를 본다. 이 아래는 인수인계 당시 기록이다.

## 현재 상태

- 구현 완료: AI 서버 LLM 엔진(Ollama Provider, Registry, Prompt, 검증, SOAP 조립, Mock), 계약, Backend(NOTE_GENERATION 작업, API, DB 마이그레이션 3개), Frontend(SOAP·근거 패널), 문서 115~121, 모델 카드, CI 설정.
- 원래 PC에서 통과한 테스트:
  - Backend: typecheck, lint, unit(251 통과·10 건너뜀), database 48, auth 94, rehab 76, consultation 13 + 새 일지 11
  - Frontend: typecheck, lint, 157
  - shared-types 278
  - Python: test_therapy_note 32, 계약 90. 전체 Python suite는 마지막 수정 이후 다시 돌리지 않음
- **미완료(핵심 AI 검증)**: 실제 LLM 평가 수치가 없다. 원래 PC(RAM 15.5 GB, 여유 0.3 GB)에서는 qwen3 4B CPU 추론이 0.06 tok/s까지 떨어져, 평가 케이스를 하나도 끝내지 못하고 중단했다. 그때까지 확인된 실측은 아래뿐이다.
  - 수동 점검: 4B는 좌우·부정·통증 점수 6을 정확히 추출했다(warm 297 s, 291 tok). 1.7B는 "안 아파요"를 negated=false로 잘못 추출했다.
  - 규칙 Baseline(전체 16건): loose P 0.963 · R 0.4815 · F1 0.642, strict F1 0.5679

## 다른 PC에서 할 일(순서)

1. `git fetch && git checkout step15` → `yarn install` → `yarn build:shared` → `yarn db:generate` → `yarn db:migrate:deploy`
2. LLM 런타임:
   ```
   docker compose --profile llm up -d ollama
   docker exec remove-ollama ollama pull qwen3:4b-instruct
   docker exec remove-ollama ollama pull qwen3:1.7b
   ```
   digest가 `apps/ai-server/app/llm/llm_model_manifest.json`과 같아야 한다(다르면 Provider가 거부).
3. 실제 평가(apps/ai-server). 메모리가 넉넉하면 `--num-ctx 8192`(기본):
   ```
   python scripts/evaluate_therapy_note.py --system qwen3-4b-instruct-q4km --split test --base-url http://127.0.0.1:11435 --out evaluation/therapy_note/results/test-qwen3-4b-instruct.json
   python scripts/evaluate_therapy_note.py --system qwen3-1.7b-q4km --split test --base-url http://127.0.0.1:11435 --out evaluation/therapy_note/results/test-qwen3-1.7b.json
   python scripts/evaluate_therapy_note.py --system rule --split test --out evaluation/therapy_note/results/test-rule-baseline.json
   ```
   dev split은 Prompt 조정용, test split은 최종 보고용이다(test로 Prompt를 고치지 않는다).
4. 파이프라인 E2E(Mock LLM):
   - AI 서버를 `AI_LLM_ENABLED=true AI_LLM_PROVIDER=mock AI_LLM_MODEL_ID=mock-rule-extractor`로 띄운다.
   - 이어서 `test/pipeline/09-therapy-note-pipeline.pipeline-spec.ts`를 실행한다(환경변수: docs/43, `PIPELINE_NOTE_MODEL_ID=mock-rule-extractor`).
5. Python 전체 suite, ruff, `export_therapy_note_fixtures.py --check`
6. 문서 122(평가), 123(벤치마크: 지연·Token·메모리), 124(최종 결과, 49개 섹션) 작성. `docs/assets/step15`에 실측 그래프와 화면 캡처를 추가한다. **측정하지 않은 수치는 쓰지 않는다.**
7. 브랜치를 Push한 뒤 CI를 확인한다. main Merge는 사용자 승인 후에만 한다.

## 로컬 설정 참고

- 포트: 1xxxx 대역, Ollama `127.0.0.1:11435`. 컨테이너 이름은 `remove-*`.
- `.env`는 Git에 없다. 새 PC에서는 `.env.example`을 복사해 새로 만든다. STEP 15 변수는 `NOTE_GENERATION_ENABLED`, `NOTE_LLM_MODEL_ID`, `AI_LLM_*`이다.
