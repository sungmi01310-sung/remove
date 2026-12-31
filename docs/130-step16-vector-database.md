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

@@HNSW@@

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
