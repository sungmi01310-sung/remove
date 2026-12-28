# 16. 데이터 거버넌스

> RE:MOVE는 **가상 데이터 기반 포트폴리오**입니다. 실제 의료기관의 진료기록 보존 의무나 개인정보 관련 법규 적합성을 충족한다고 주장하지 않습니다. 이 문서는 설계 원칙과 현재 구현 상태를 구분해서 적습니다.
> 상태 표기: ✅ 구현·검증 · 🟨 구조만 구현(동작은 후속 STEP) · ⬜ 계획

## 1. 기관별 데이터 격리

| 계층 | 수단 | 상태 |
|---|---|---|
| DB 관계 | `(organization_id, id)` 복합 유니크 + 자식 `(organization_id, parent_id)` 복합 FK(45개)로 교차 기관 연결 차단 | ✅ DB 테스트 |
| DB 역할·유형 | Patient/Therapist ↔ Membership 역할, GaitResult ↔ GAIT, Consultation ↔ 같은 환자 AUDIO_RECORDING 동의 | ✅ DB 테스트 |
| 조회 | 모든 쿼리에 `organizationId` 조건(서비스 계층 규칙) | 🟨 STEP 05~06 |
| 인가 | JWT + RBAC + 활성 CareAssignment 확인 | ⬜ STEP 05 |
| RAG | Qdrant payload `organizationId` 필수 필터(서버가 생성), 환자 데이터는 벡터화하지 않음 | ⬜ STEP 16 |
| RLS | PostgreSQL Row Level Security | ⬜ 3차 검토(미적용) |

> 현재 업무 API(환자·측정 조회 등)는 **구현하지 않았습니다.** 인증이 없는 상태에서 환자 데이터를 반환하는 공개 API를 만들지 않기 위해서입니다. 따라서 "API 접근 제어 검증"은 아직 해당 사항이 없습니다.

## 2. 동의 정책

| 유형 | 필요한 기능 | 철회 시 |
|---|---|---|
| CAMERA | 자세·운동·보행 분석 | 신규 측정 불가. 기존 요약은 유지(삭제는 별도 요청) |
| AUDIO_RECORDING | 상담 녹음·STT | 진행 중 작업 취소, 미삭제 녹음 즉시 삭제 |
| OPTIONAL_MEDIA_STORAGE | 원본 영상·음성 보관(기본 미보관) | 보관 중 원본 즉시 삭제 |
| AI_PROCESSING | 내부 AI 분석 | 분석 작업 차단 |
| EXTERNAL_LLM_PROCESSING | 외부 LLM으로 마스킹된 텍스트 전송 | SOAP 자동 생성·어시스턴트 비활성(수동 작성은 가능) |

- **이력 보존** ✅: 철회는 같은 행에 `status=REVOKED`, `revoked_at`을 기록합니다(`granted_at`은 보존). 재동의는 새 행으로 남깁니다. 철회된 동의는 되돌릴 수 없습니다(트리거). 유형별 GRANTED는 하나뿐입니다(부분 유니크).
- **최신 상태 조회** ✅: 인덱스 `(organization_id, patient_id, consent_type, granted_at DESC)`.
- **AI 작업 전 동의 확인** 🟨: 녹음과 동의의 연결은 DB가 강제합니다. 요청 시점에 GRANTED인지는 서비스 계층(`ConsentService.require`, STEP 06)이 확인합니다.

## 3. 파일 저장 정책

| 원칙 | 구현 |
|---|---|
| DB에 파일 원문 저장 금지(Base64 포함) | `media_assets`는 bucket·storage_key·checksum 등 메타데이터만 ✅ |
| 공개 URL 저장 금지 | storage key만 저장하고, 접근 시 권한 검증 후 짧은 유효기간의 presigned URL ⬜ STEP 12 |
| 원본 영상 기본 미저장 | 실시간 분석은 브라우저에서 처리. 보행 영상은 임시 저장 후 분석이 끝나면 삭제(`expires_at`) ⬜ STEP 12 |
| 관절 좌표 시계열 | DB 행으로 적재하지 않고 Object Storage 파일 + `motion_series_artifacts` 메타 🟨 |
| 삭제·만료 | 만료 배치: `expires_at < now()` → 저장소 객체 삭제 → `deleted_at` 기록. 순서는 **객체 삭제 성공 후 DB 갱신**, 실패하면 재시도 ⬜ |
| 모델 가중치 | Object Storage(`model_versions.artifact_key`), DB·Git에는 넣지 않음 ✅(구조) |

## 4. 로그와 개인정보 보호

| 대상 | 정책 | 상태 |
|---|---|---|
| 애플리케이션 로그 | JSON 로그. 키 이름 기반 마스킹(password, token, authorization, database url …). Request Body·쿼리스트링 미기록 | ✅ STEP 02 |
| DB 접속 정보 | Health 응답·로그에 미노출(테스트로 검증), Prisma 쿼리 로그(파라미터 포함) 비활성 | ✅ |
| 감사 로그 | `audit_logs`: 행위·리소스 종류·ID·요청 ID·민감하지 않은 메타데이터만. **append-only 트리거** | ✅ 구조·트리거 / ⬜ 기록 로직(STEP 05) |
| 알림 | 본문에 의료 정보 원문 금지("새 피드백이 있습니다" 수준) | ✅ 규칙(Seed 준수) |
| 전사 원문 | `transcripts.transcript_text`는 S2. 로그·Job payload·오류 메시지에 복제 금지 | 🟨 규칙(STEP 14 적용) |

## 5. 데이터 삭제 정책

| 데이터 | 방식 |
|---|---|
| User | 삭제 요청 → 30일 유예 → 이메일·이름 익명화(감사 로그 참조 유지) |
| Patient와 임상 데이터 | 유예 후 측정·운동·상담·기록 HD(하위는 CASCADE 또는 명시적 순서) → Patient 익명화 |
| CareAssignment, Consent | 삭제하지 않고 상태 종료(이력) |
| 승인된 TherapyNote | 불변(트리거). 환자 삭제 배치만 별도 권한 절차로 처리(STEP 21에서 설계) |
| AIJob / Notification | 90일 후 HD |
| AuditLog | 1년 후, 배치가 `SET LOCAL remove.audit_purge = 'on'`을 설정한 트랜잭션에서만 DELETE |
| Object Storage / Qdrant | DB와 같은 ACID 트랜잭션이 아님 → **정합성 배치**: (1) DB에서 삭제 표시 (2) 외부 객체·포인트 삭제 (3) 성공 시 완료 기록, 실패 시 재시도 큐. 반대 방향(DB에 없는 고아 객체)은 주기적 스캔으로 정리 |

> 주의: 실제 의료기관이라면 진료기록 법정 보관 의무 때문에 위 삭제 정책을 그대로 쓸 수 없습니다. 이 정책은 데모 전용입니다.

## 6. AI 작업 데이터 보호

- `ai_jobs`에는 대상 FK·상태·오류 코드만 저장합니다. 입력 원문이나 환자 식별정보를 payload·`error_message`에 복제하지 않습니다(`error_message` ≤ 500자, 마스킹된 메시지).
- `ai_executions`에는 지연·토큰·비용·`trace_id`·`prompt_version`만 저장합니다. **전체 프롬프트와 응답 원문은 기본으로 저장하지 않습니다.**
- 외부 LLM 호출 전에 PII를 마스킹하고, `EXTERNAL_LLM_PROCESSING` 동의를 확인합니다(STEP 15).
- 모델 평가(`model_evaluations`)는 실제 실험을 수행한 뒤에만 기록합니다. Seed에서 만들지 않습니다. `ModelStatus.VALIDATED`는 내부 테스트 통과만 의미하며, 임상 검증이나 의료기기 인증이 아닙니다.
- `ModelOrigin.SELF_TRAINED`는 직접 학습한 모델에만 씁니다(MediaPipe·Whisper·외부 LLM은 THIRD_PARTY_PRETRAINED / EXTERNAL_API).

## 7. 실제 데이터 사용 제한

| 규칙 | 현재 상태 |
|---|---|
| 실제 환자 식별정보 수집 금지 | 스키마에 실명·주민번호·주소·연락처 필드 없음 ✅ |
| 시연 데이터는 가상 | Seed: 기관 `is_demo=true`, 이메일 `*.demo@example.test`, 환자 "가상 환자 NN", 측정 `algorithm_version='synthetic-seed'`, `capture_metadata.synthetic=true`, 템플릿 `is_demo=true` + `demoOnly`, 전사 `origin=SYNTHETIC` ✅(DB 테스트로 검증) |
| 가짜 AI 결과 금지 | Seed에 ModelVersion·ModelEvaluation·AIExecution 없음, AIJob은 QUEUED만, TherapyNote는 DRAFT만 ✅ |
| 데모 비밀번호 | 소스에 없음. `SEED_DEMO_PASSWORD`가 없으면 로그인 불가(`password_hash=null`) ✅ |
| Seed 실행 범위 | `NODE_ENV=production` 거부, 로컬이 아닌 DB는 `SEED_ALLOW_REMOTE=true` 필요 ✅ |
| 학습 데이터 | 동의받은 테스트 데이터·라이선스 확인된 공개 데이터만(datasets/README.md) ⬜ STEP 11 |
