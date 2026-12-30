# Model Card — qwen3-4b-instruct-q4km (STEP 15 치료 일지 사실 추출)

| 항목 | 값 |
|---|---|
| 모델 ID(RE:MOVE) | `qwen3-4b-instruct-q4km` |
| 원본 | Ollama 라이브러리 `qwen3:4b-instruct` (Qwen3 4B Instruct) |
| digest | `0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0` |
| 크기·양자화 | 2,497,293,803 B · Q4_K_M · 4.0B 파라미터(`ollama show`) |
| 라이선스 | Apache-2.0(`ollama show` 표기) |
| 종류 | **사전 학습 모델** — 이 프로젝트에서 학습·미세조정하지 않음 |
| 런타임 | Ollama 0.40.26(CPU, llama.cpp), 로컬 전용 |
| 승인 상태 | `TECHNICAL_DEMO_ONLY` (포트폴리오 기술 시연용, 임상 사용 승인 아님) |
| 평가 상태 | `SYNTHETIC_DATASET_ONLY` — 직접 작성한 합성 상담 16건(dev 8 / test 8)으로만 평가 |

## 사용 범위

- 용도: 치료사가 확정한 상담 전사본에서 **말한 사실**을 근거 인용과 함께 JSON으로 추출한다. SOAP 문장은 서버가 검증된 사실로 조립한다.
- 금지 용도: 진단, 예후, 처방, 치료 계획 결정, 위험도 판정, 자동 기록 확정.

## 알려진 위험

- 근거 인용을 바꿔 쓰거나 근거와 무관한 문장을 만들 수 있다. 서버 검증기(문서 120)가 REJECT·REVIEW로 걸러 낸다.
- 부정, 좌우, 숫자를 잘못 옮길 수 있다. 같은 계열의 1.7B 모델에서 "안 아파요"를 `negated=false`로 낸 실제 사례가 있다.
- CPU, 메모리 압박 환경에서는 한 상담에 수 분에서 수십 분이 걸린다(문서 123).

## 평가 결과

문서 122를 참고한다. 측정한 값만 기록했다.
