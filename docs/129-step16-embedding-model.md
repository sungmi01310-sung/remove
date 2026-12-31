# 129. STEP 16 임베딩·재정렬 모델

## 1. 설치하고 비교한 모델

| 모델 | 용도 | 차원 | 최대 토큰 | 크기 | 라이선스 | 상태 |
|---|---|---:|---:|---:|---|---|
| [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) | 임베딩 | 384 | 512 | 488 MB | MIT | 기본 |
| [multilingual-e5-base](https://huggingface.co/intfloat/multilingual-e5-base) | 임베딩 | 768 | 512 | 1,129 MB | MIT | 비교용 |
| [bge-m3](https://huggingface.co/BAAI/bge-m3) | 임베딩 | 1024 | 8192 | 2,288 MB | MIT | 비교용 |
| [mmarco-mminilmv2-l12](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1) | 재정렬 | - | 512 | 488 MB | Apache-2.0 | 기본 |
| [bge-reranker-v2-m3](https://huggingface.co/BAAI/bge-reranker-v2-m3) | 재정렬 | - | 8192 | 2,288 MB | Apache-2.0 | 비교용 |

파일마다 SHA-256과 크기를 `apps/ai-server/app/rag/model_manifest.json`에 고정했다. 모델 파일은 Git에 넣지 않는다.

## 2. 선택 이유

기본 임베딩은 `multilingual-e5-small`이다. dev에서 세 모델의 차이는 24문항 중 한두 문항이라 품질로 순위를 정할 수 없었다. 질문 임베딩이 가장 빠르고 메모리를 적게 써서 골랐다. test에서는 `multilingual-e5-base`가 벡터 검색만 쓸 때 MRR이 더 높았다(1.000 대 0.960). 재정렬까지 하면 기본 설정도 1.000이다. 설정은 test를 보기 전에 정했고 그 뒤 바꾸지 않았다.

기본 재정렬 모델은 `mmarco-mminilmv2-l12`다. `bge-reranker-v2-m3`는 답할 수 없는 질문을 더 잘 구분했지만 이 PC에서 상위 20개 재정렬에 5초 넘게 걸렸다.

## 3. 입력 규칙

- E5 계열은 질문 앞에 `query: `, 문서 앞에 `passage: `를 붙인다. BGE-M3는 붙이지 않는다. 규칙은 manifest에 있다.
- 최대 길이를 넘는 입력은 자르지 않고 거절한다.
- 결과는 차원, 유한값, L2 노름 1을 확인한다. 하나라도 어긋나면 실패한다.

## 4. 모델 식별

모델 키는 `모델ID@Revision 앞 12자리`다. 벡터마다 이 키를 저장하고, 검색할 때 키가 같은 벡터만 비교한다. AI 서버에 설치된 모델의 키가 다르면 검색하지 않고 오류를 낸다.

## 5. 설치

```bash
python -m pip install -r requirements-rag.txt        # apps/ai-server
node scripts/setup-rag-models.mjs                    # 기본 두 모델, 약 980 MB
node scripts/setup-rag-models.mjs --models bge-m3    # 비교용
node scripts/setup-rag-models.mjs --check            # 내려받지 않고 체크섬만 확인
```

AI 서버는 `HF_HUB_OFFLINE=1`로 동작하며 실행 중 외부 저장소에 접속하지 않는다.
