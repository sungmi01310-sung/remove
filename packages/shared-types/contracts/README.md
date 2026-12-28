# AI 데이터 계약 (contracts/)

| 파일 | 설명 |
|---|---|
| `ai-contract.schema.json` | `apps/ai-server/app/schemas/contracts.py`(Pydantic)에서 **생성**된 JSON Schema. 직접 수정 금지 — `python scripts/export_contract_schema.py` |
| `fixtures/valid/*.json` | 두 언어 모두 통과해야 하는 예제 `{ model, description, payload }` |
| `fixtures/invalid/*.json` | 거부되어야 하는 예제 `{ model, reason, schemaDetectable, payload }` |

- `schemaDetectable: true` — JSON Schema만으로 거부됨(TS ajv 테스트와 Pydantic 모두 거부)
- `schemaDetectable: false` — 필드 간 규칙(랜드마크 index 중복, 시간 순서, status/value 일관성 등)이라 Pydantic `model_validator`에서만 거부됨
- `pose-frame-nan.json`은 의도적으로 표준 JSON이 아니다(`NaN` 리터럴). TS `JSON.parse`는 파싱 단계에서, Python은 `allow_inf_nan=False`로 거부한다.
- 모든 값은 형식 검증용 **가상 값**이며 실제 측정 결과가 아니다.
