# 41. Object Storage 아키텍처 — 업로드 · 검증 · 다운로드 · 정리

## 1. 저장소

| 환경 | 구현 | 비고 |
|---|---|---|
| 로컬·CI | **RustFS** `rustfs/rustfs:1.1.0` (S3 호환, Apache-2.0) | MinIO 커뮤니티 배포 중단으로 STEP 02에서 결정(docs/12). API는 MinIO와 같은 S3 프로토콜 |
| 배포 | AWS S3 | 같은 `@aws-sdk/client-s3`/`boto3` 코드, 엔드포인트·자격 증명만 교체 |

- 버킷 `remove-private`는 **비공개**. Worker 기동 시 없으면 생성하고(정책 미설정 = 비공개), 공개 정책이 감지되면 오류 로그를 남긴다. Public Bucket을 쓰지 않는다.
- PostgreSQL에는 메타데이터(`media_assets`)만, 파일 본문은 저장소에. 모델 파일은 환자 업로드와 분리(STEP 11 `model-artifacts` 버킷 예정).
- 내부 주소(`OBJECT_STORAGE_ENDPOINT=http://object-storage:9000`)와 브라우저 주소(`OBJECT_STORAGE_PUBLIC_ENDPOINT=http://localhost:9000`)를 분리했다. 서명 URL은 브라우저 주소로 서명한다.

## 2. 메타데이터 (`media_assets` 확장)

| 컬럼 | 설명 |
|---|---|
| purpose | EXERCISE_MEDIA / ANALYSIS_INPUT / ANALYSIS_ARTIFACT / AUDIO_RECORDING / RAG_DOCUMENT / REPORT / DIAGNOSTIC_TEST |
| status | PENDING_UPLOAD → VERIFYING → READY / REJECTED → DELETE_PENDING → DELETED |
| storage_key | 최종 키 `organizations/{orgId}/files/{uuid}` (사용자 파일명·환자 정보 미포함) |
| staging_key | 업로드 대기 키 `staging/{orgId}/{uuid}/{nonce}` |
| checksum | 클라이언트 선언 SHA-256(서버가 다시 계산해 비교) |
| original_file_name | 표시용(경로 성분·제어 문자 제거, CHECK) |
| uploaded_by_membership_id, upload_expires_at, verified_at, rejection_reason, storage_provider |

기존 행은 READY로 백필(삭제 기록이 있으면 DELETED), 용도는 media_type에서 유추.

## 3. 업로드 Sequence (Presigned URL + 서버 검증)

```mermaid
sequenceDiagram
  autonumber
  participant FE as 브라우저
  participant API as NestJS API
  participant PG as PostgreSQL
  participant S3 as Object Storage
  FE->>FE: SHA-256 계산(Web Crypto)
  FE->>API: POST /files/upload-intent {purpose, fileName, mimeType, sizeBytes, sha256}
  API->>API: 인증·용도 정책·MIME 허용 목록·크기·(환자 파일) 담당 관계·동의
  API->>PG: media_assets PENDING_UPLOAD (staging_key, upload_expires_at)
  API->>S3: presign PUT(staging_key, Content-Type, Content-Length, 300초)
  API-->>FE: {fileId, uploadUrl, requiredHeaders, expiresAt}
  FE->>S3: PUT uploadUrl (staging)
  FE->>API: POST /files/:id/complete
  API->>PG: PENDING_UPLOAD → VERIFYING (조건부 — 동시 complete 직렬화)
  API->>S3: HEAD staging (크기)
  API->>S3: GET staging 스트림 → SHA-256·magic bytes·UTF-8/JSON 검사
  alt 통과
    API->>S3: COPY staging → 최종 키, DELETE staging
    API->>PG: READY, verified_at
    API-->>FE: 200 FileView(READY)
  else 실패
    API->>S3: DELETE staging
    API->>PG: REJECTED(rejection_reason)
    API-->>FE: 422 FILE_UPLOAD_INVALID(reason)
  end
```

- 서명 URL은 만료 전 **재사용될 수 있다**고 가정한다. 그래서 검증 대상은 staging 키이고, 검증 통과분만 서버가 새 최종 키로 복사한다 → 검증 후 누군가 같은 URL로 다시 PUT해도 최종 파일은 바뀌지 않는다.
- `complete` 요청을 받았다고 성공 처리하지 않는다: 객체 존재, 정확한 버킷·키, 크기, SHA-256, 실제 파일 구조(PNG·JPEG·MP4 ftyp·WebM EBML, 텍스트는 UTF-8·NUL 없음, JSON은 파싱), 업로더 Membership 일치, 업로드 만료.
- 거부 사유 코드: `NOT_UPLOADED`, `SIZE_MISMATCH`, `CHECKSUM_MISMATCH`, `CONTENT_TYPE_MISMATCH`, `UPLOAD_EXPIRED`.

## 4. 용도별 정책 (STEP 07)

| purpose | 허용 MIME | 최대 | 대상 | 비고 |
|---|---|---|---|---|
| DIAGNOSTIC_TEST | text/plain, application/json, image/png | 1MB | ADMIN·THERAPIST | `ENABLE_DEV_PIPELINE_CHECK` + 비운영 전용, 합성 파일만 |
| ANALYSIS_INPUT | video/mp4, video/webm, image/jpeg, image/png | `FILE_MAX_ANALYSIS_INPUT_BYTES`(100MB) | 담당 치료사·환자 본인 | 동의(CAMERA, OPTIONAL_MEDIA_STORAGE) 필요. **이번 단계에서 실제 환자 영상은 업로드하지 않는다** |
| 그 외 | — | — | — | 아직 개방하지 않음(404 FEATURE_DISABLED) |

## 5. 다운로드 · 접근 제어

- `GET /files/:id/download`: **서버 경유 스트리밍**(권한 확인 → 감사 로그 → 저장소 GET). 다운로드용 서명 URL은 발급하지 않는다 → 권한이 끝나면 즉시 접근이 막힌다(이미 발급된 서명 URL이 남는 문제 없음).
- 응답 헤더: `Content-Disposition: attachment`(RFC 5987 filename*), `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`(helmet).
- 권한: 다른 기관 → 404, 환자 파일 → 담당 치료사(VIEW_CLINICAL) 또는 환자 본인(VIEW_OWN_RECORDS), DIAGNOSTIC_TEST → 업로더 또는 같은 기관 ADMIN, READY 외 상태 → 409 `FILE_NOT_READY`, DELETED → 404. 거부는 ACCESS_DENIED 감사 로그.
- 키 안전성: 서버가 만든 형식만 허용(정규식), AI 서버도 버킷 일치·키의 조직 ID = 요청 조직 ID를 확인한다. 임의 버킷·경로 이동 불가.
- 서명 URL·접근 키·객체 내용은 로그에 남기지 않는다.

## 6. 삭제 · 정리

| 상황 | 처리 |
|---|---|
| 사용자 삭제 요청 | DELETE_PENDING(진행 중 분석 작업이 쓰는 파일은 거부). 응답은 "삭제 대기"이며 물리 삭제 완료로 표시하지 않음 |
| 정리 배치(Worker, 30초) | DELETE_PENDING → 객체 삭제 → DELETED(deleted_at). 실패하면 다음 주기에 재시도 |
| 업로드 이탈 | PENDING_UPLOAD + 만료 → staging 삭제 → REJECTED(UPLOAD_EXPIRED) |
| 저장소 일시 장애 중 complete | VERIFYING → PENDING_UPLOAD로 되돌리고 503 `STORAGE_UNAVAILABLE`(재시도 가능) |

## 7. 한계(포트폴리오 프로토타입)

- 로컬 개발에서는 저장소 관리자 계정을 앱이 그대로 쓴다. 운영에서는 버킷 범위 최소 권한 키(IAM)로 분리한다.
- 바이러스 검사·영상 트랜스코딩은 없다. 실제 환자 영상·음성 저장 전 **보존 기간·삭제·동의 정책을 확정**해야 한다(docs/16, docs/32).
- 브라우저 직접 업로드는 저장소 CORS 설정이 필요하다(로컬 RustFS 설정은 docs/43 참고).
