# 144. STEP 17 근거와 문장 검증

![근거 확인 순서](assets/step17/diagrams/08-evidence-pipeline.png)

## 1. 근거

도구가 읽은 항목마다 `E001`부터 번호를 붙여 DB에 등록한다. 번호는 그 실행 안에서만 뜻이 있다.

| 항목 | 내용 |
|---|---|
| 종류 | 자세, 운동, 보행, 수행 기록, 전사, 일지, 문서, 환자 기록 집계 |
| 원본 | 원본 ID, 버전, 기록 시각, 검토 상태, 품질 |
| 값 | 지표, 값, 단위, 계산 내역 |
| 문장 | 원문 인용, 화자, 시작·끝 시각 |
| 확인용 | 내용 해시, 원본 상태 지문, 범위 표시 |

등록한 근거는 바꿀 수 없다(DB 트리거). 다시 읽을 때마다 원본의 현재 상태를 지문과 비교해 `CURRENT`, `STALE`(바뀜), `REVOKED`(볼 수 없음)로 나눈다.

## 2. 근거 합치기

LLM 없이 규칙으로 처리한다. 뺀 항목은 이유와 건수를 화면에 보여 준다.

| 빼는 이유 | 기준 |
|---|---|
| `NOT_REVIEWED` | 검토하지 않았거나 반려한 기록 |
| `LOW_QUALITY` | 품질이 부족한 측정 |
| `OUT_OF_PERIOD` | 요청한 기간 밖(한국 시간 기준) |
| `EXPERIMENTAL_MODEL` | 켜지 않은 실험용 결과 |
| `DUPLICATE` | 같은 원본의 같은 항목 |
| `SOURCE_CHANGED`, `SOURCE_ACCESS_REVOKED` | 조회한 뒤 바뀌거나 볼 수 없게 된 원본 |

같은 시각의 같은 지표인데 값이나 단위가 다르면 어느 쪽이 맞는지 정하지 않고 충돌로 함께 보여 준다. 다른 환자 범위의 근거가 하나라도 섞이면 골라내지 않고 실행을 끝낸다.

## 3. 문장을 누가 쓰는가

- **서버(규칙)**: 측정값, 변화량, 건수, 문서 인용, 확인 항목.
- **LLM**: 확정한 전사와 승인한 일지를 정리한 문장. 최대 8개이고, 문장마다 근거 번호가 있어야 한다.

측정값은 LLM에 보내지 않는다. 숫자를 잘못 옮길 일이 없고 CPU 시간도 줄어든다.

LLM에 넣는 원문은 최대 28개, 3,600자다. 넘쳐서 뺀 기록이 있으면 결과를 `PARTIAL`로 표시한다.

## 4. 문장 확인

| 표시 | 막는 문제 |
|---|---|
| `CITATION_NOT_FOUND` | 없는 근거 번호 |
| `NUMBER_NOT_IN_EVIDENCE`, `UNIT_CHANGED`, `DATE_NOT_IN_EVIDENCE` | 근거에 없는 숫자, 바뀐 단위, 없는 날짜 |
| `CALCULATION_MISMATCH` | 두 값의 차이와 다른 변화량 |
| `LATERALITY_NOT_IN_EVIDENCE` | 근거에 없는 왼쪽·오른쪽 |
| `NEGATION_MISMATCH` | "아프지 않다"를 "아프다"로 바꿈 |
| `INSTRUCTION_AS_PERFORMED` | "해 주세요"를 "했다"로 바꿈 |
| `ATTRIBUTION_CHANGED` | 환자 말을 치료사 판단으로 바꿈 |
| `CLINICAL_JUDGEMENT`, `ADVICE_NOT_IN_EVIDENCE` | 근거에 없는 평가나 권고 |
| `UNSAFE_CONTENT` | 링크, HTML, SQL, 지시문 |
| `LOW_TEXT_SUPPORT` | 근거와 겹치는 단어가 30% 미만 |

결과는 문장마다 `SUPPORTED_BY_REFERENCE`(통과), `REVIEW_REQUIRED`(통과했지만 확인 필요)로 남는다. `UNSUPPORTED`, `NUMERIC_MISMATCH`, `INVALID_CITATION`, `STALE_SOURCE`, `SOURCE_ACCESS_REVOKED`는 결과에서 뺀다. 뺀 문장은 내용 없이 이유와 개수만 보여 준다.

통과하지 못한 LLM 문장은 한 번만 고쳐 쓴다. 그래도 남는 문장이 없으면 새로 쓰지 않고 원문 일부를 그대로 보여 준다.

## 5. 한계

규칙은 글자와 형식을 비교한다. 단어가 많이 겹치면서 뜻이 달라진 문장은 놓칠 수 있다. `SUPPORTED_BY_REFERENCE`는 의미 전체나 의학적 정확성을 보장하지 않는다. 그래서 LLM이 쓴 문장이 들어가는 업무는 모두 치료사 승인을 거친다.
