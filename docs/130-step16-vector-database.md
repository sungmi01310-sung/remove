# 130. STEP 16 벡터 데이터베이스

PostgreSQL 17 + pgvector 1.0.0 + pg_trgm 1.6. 별도 벡터 DB를 두지 않았다. 권한 조건과 유사도 계산을 한 SQL에서 처리하기 위해서다.

## 1. 테이블

| 테이블 | 내용 |
|---|---|
| `knowledge_documents` | 제목, 유형, 공개 범위, 출처, 현재 공개 버전 |
| `knowledge_document_versions` | 원본 파일, 상태, 추출 결과, 처리 버전, 검토자 |
| `knowledge_chunks` | 조각 본문, 검색용 텍스트, 원문 위치, 쪽, 절 |
| `knowledge_embeddings` | 조각 × 모델별 벡터. 기본 키 `(chunk_id, model_key)` |
| `knowledge_embedding_indexes`, `knowledge_corpus_states` | 기관별 재색인 상태와 현재 모델 |
| `knowledge_publication_history` | 공개, 교체, 철회, 삭제 이력(수정·삭제 불가) |
| `knowledge_permissions` | 등록·공개 권한 |
| `knowledge_questions`, `knowledge_citations` | 질문, 답변, 인용 위치 |
| `knowledge_retrieval_logs` | 검색 시간과 건수. 질문 내용은 없음 |

DB가 직접 막는 것: 문서마다 공개 버전은 하나(부분 고유 색인), 벡터 차원 불일치(CHECK), 조각 수정(트리거), 공개 이력 변경(트리거), 모의 출력에 실제 모델 digest 기록(CHECK).

## 2. 검색 SQL

모든 검색은 아래 조건을 SQL에 직접 넣는다. 전부 찾은 뒤 거르지 않는다.

```sql
WHERE e.model_key = '…' AND d.active_version_id = v.id AND v.status = 'PUBLISHED'
  AND d.deleted_at IS NULL AND (d.organization_id = $1 OR d.visibility = 'GLOBAL')
ORDER BY e.embedding <=> $2 LIMIT 20
```

값은 모두 바인딩한다. `model_key`와 차원만 코드의 허용 목록에서 가져와 SQL에 쓴다. 부분 색인이 쓰이려면 상수여야 하기 때문이다.

## 3. 정확한 검색과 HNSW

기본값은 정확 검색이다. 합성 384차원 벡터로 서비스와 같은 SQL을 100번씩 실행해 정했다(상위 20개, `ef_search` 100).

| 벡터 수 | 볼 수 있는 비율 | 정확 검색 p50 / p95 | HNSW p50 / p95 | HNSW recall@20 | 색인 |
|---:|---:|---:|---:|---:|---|
| 1,000 | 98% | 3.1 / 4.3 ms | 5.3 / 6.4 ms | - | 안 씀 |
| 1,000 | 2% | 2.4 / 3.6 ms | 4.9 / 6.0 ms | - | 안 씀 |
| 10,000 | 98% | 9.3 / 10.7 ms | 5.6 / 7.5 ms | 1.000 | 사용 |
| 10,000 | 2% | 5.2 / 7.1 ms | 12.4 / 15.4 ms | 0.847 | 사용 |
| 50,000 | 98% | 56.1 / 67.1 ms | 5.4 / 8.2 ms | 0.9995 | 사용 |
| 50,000 | 2% | 10.7 / 12.4 ms | 17.0 / 23.1 ms | 0.711 | 사용 |

- 1,000개에서는 HNSW 모드로 실행해도 PostgreSQL이 색인을 쓰지 않았다. 실행 계획이 전체 비교를 골랐다.
- 대부분의 문서를 볼 수 있으면 5만 개부터 HNSW가 약 10배 빠르고 recall 손실이 거의 없다.
- **기관이 볼 수 있는 문서가 2%뿐이면 HNSW가 더 느리고 정답의 약 30%를 놓쳤다(5만 개).** 색인이 먼저 가까운 벡터를 고르고 권한 조건으로 거르기 때문이다.

기관마다 자기 문서만 보는 구조라 좁은 범위가 일반적이다. 지금 규모(조각 수백 개)에서는 정확 검색이 빠르고 빠뜨리는 것도 없다. 문서가 수만 조각으로 늘면 다시 측정하고, 기관별 분할(partition)을 먼저 검토한다.

색인 사용 여부는 `pg_stat_user_indexes`의 실행 횟수로 확인했다. 5만 개에서 임베딩 테이블은 102 MB, HNSW 색인도 102 MB, 색인 생성은 14.8초다. 원본 결과와 실행 계획은 [vector-search.json](assets/step16/benchmarks/vector-search.json)에 있다.

Docker 기본 공유 메모리(64 MB)에서는 1만 개 색인의 병렬 생성이 실패했다. Compose의 PostgreSQL에 `shm_size: 256mb`를 설정했다.

## 4. 마이그레이션

- `step16` 마이그레이션 두 개가 확장, enum, 테이블, 색인을 만든다. 기존 표의 데이터를 지우지 않는다.
- 이미지는 기존 `postgres:17-alpine`에 pgvector만 추가해 만든다(`infrastructure/postgres/Dockerfile`). 정렬 규칙이 바뀌지 않도록 Debian 기반 공식 이미지로 바꾸지 않았다. 데이터 볼륨을 그대로 쓴다.
- 작업 전에 전체 DB를 백업했다. 백업을 실제로 복원해 보지는 않았다.
- pgvector 확장을 설치하려면 DB 관리자 권한이 필요하다. 운영에서는 관리자가 확장을 먼저 설치해야 한다.

```bash
docker compose build postgres && docker compose up -d postgres
corepack yarn db:migrate:deploy
```

## 5. 재색인

새 모델의 벡터를 기존 벡터 옆에 만든다. 모두 만들어지면 관리자가 전환하고, 전환할 때 빠진 조각이 없는지 다시 센다. 이전 모델의 벡터를 지우지 않으므로 바로 되돌릴 수 있다. 쓰지 않는 모델의 벡터를 자동으로 지우는 기능은 없다.

공용 문서는 기본 모델과 각 기관이 쓰는 모델로 함께 임베딩한다. 서버의 기본 모델 환경 변수를 바꾸면 재색인하지 않은 기관은 공용 문서를 찾지 못한다. 모델은 관리자 화면의 재색인으로 바꿔야 한다.
