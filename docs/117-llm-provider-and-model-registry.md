# 117. LLM Provider & Model Registry

## Provider 인터페이스

`apps/ai-server/app/llm/providers.py`

| 구성 | 역할 |
|---|---|
| `LlmProvider` (ABC) | `identity()`, `health()`, `generate_json(messages, schema, config)` |
| `OllamaProvider` | 로컬 Ollama HTTP API. 설정은 `httpx(follow_redirects=False, trust_env=False)`라서 프록시 환경변수와 Redirect를 따르지 않는다. 시작할 때 `verify()`가 두 가지를 확인한다. `/api/tags`의 모델 digest가 허용 목록 값과 같은지, `/api/version`이 응답하는지. 생성은 `/api/chat`(`format`=JSON Schema, `think:false`, `stream:false`, `options` temperature·seed·top_p·num_ctx·num_predict)로 한다 |
| `MockProvider` | 규칙 기반 추출기(Baseline A) 또는 테스트가 지정한 응답을 돌려준다. `providerType=MOCK`, digest와 Token은 `null`이다. **production에서는 선택할 수 없다**(설정 검증 + registry 이중 차단) |

외부 Provider(OpenAI 등)는 구현하지 않았다. 추가하려면 별도 Provider 클래스, 사용자 승인, 목적별 동의, 비용 설정이 모두 필요하다. 장애 시 다른 Provider로 자동 전환(Fallback)하는 코드는 없다.

## 로컬 런타임

| 항목 | 값 |
|---|---|
| 런타임 | Ollama 0.40.26, 이미지 digest `sha256:668c3d617fb5…52b5`(고정) |
| Compose | `ollama` 서비스, `profiles: ["llm"]`, 컨테이너명 `remove-ollama`, `127.0.0.1:${OLLAMA_HOST_PORT:-11435}` → 11434 (다른 프로젝트의 11434와 충돌 회피, 외부 노출 없음) |
| 리소스 | `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `mem_limit ${OLLAMA_MEM_LIMIT:-6g}` |
| AI 서버 접근 | Compose 네트워크 내부 `http://ollama:11434` |

시작 방법: `docker compose --profile llm up -d ollama` → `docker exec remove-ollama ollama pull qwen3:4b-instruct`

## Model Registry (`llm_model_manifest.json`)

| modelId | upstream | digest(앞 12자) | 크기 | 양자화 | 라이선스 | 승인 상태 | 허용 환경 |
|---|---|---|---|---|---|---|---|
| `qwen3-4b-instruct-q4km` | `qwen3:4b-instruct` | `0edcdef34593` | 2,497,293,803 B | Q4_K_M (4.0B) | Apache-2.0 | `TECHNICAL_DEMO_ONLY` | dev, test, production |
| `qwen3-1.7b-q4km` | `qwen3:1.7b` | `8f68893c685c` | 1,359,293,444 B | Q4_K_M (2.0B) | Apache-2.0 | `COMPARISON_ONLY` | dev, test |
| `mock-rule-extractor` | — | — | — | — | — | `TEST_ONLY` | dev, test |

- digest, 크기, 라이선스는 실제로 pull한 모델의 `ollama show`·`/api/tags` 값을 옮긴 것이다.
- 모두 **사전 학습 모델(PRETRAINED_MODEL)** 이며 이 프로젝트에서 미세조정하지 않았다. 평가 상태는 `SYNTHETIC_DATASET_ONLY`다(합성 데이터셋으로만 평가, 임상 검증 아님).
- `resolve_model(modelId, environment, provider)`가 거부하는 경우는 다음과 같다.
  - 허용 목록에 없는 모델: `LLM_MODEL_NOT_ALLOWED`
  - production에서 Mock: `LLM_MOCK_NOT_ALLOWED`
  - Provider와 모델 종류 불일치: `LLM_PROVIDER_MODEL_MISMATCH`
- Backend는 작업 생성 시 `NOTE_LLM_MODEL_ID`를 고정한다. AI 서버 설정 모델과 다르면 `LLM_MODEL_MISMATCH`로 거부한다(조용한 모델 교체 방지).
- 저장 메타데이터: providerType, modelId, upstreamModel, modelDigest, runtimeVersion. `analysis_results.model_version`에는 digest 앞 40자를 저장하고, Mock은 `null`이다.

## 모델 선택 이유와 한계

- 개발 PC(RAM 15.5 GB, GPU 없음, Docker WSL 메모리 7.5 GB)에서 돌릴 수 있는 크기로 4B Q4를 골랐다. 7B 이상은 내려받지 않았다("대형 모델을 무리하게 다운로드하지 않음").
- 1.7B는 비교용이다. 실제 점검에서 "안 아파요"를 `negated=false`로 출력한 사례가 있었다(문서 122).
- 측정 속도와 메모리는 문서 123에 있다. CPU, 메모리 압박 환경이라 매우 느리다.
