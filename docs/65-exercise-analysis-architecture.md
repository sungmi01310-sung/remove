# 65. 운동 동작 분석 아키텍처

```mermaid
flowchart LR
  subgraph Browser[브라우저]
    CAM[카메라] --> MP[MediaPipe Pose\nWorker/GPU]
    MP --> SK[Skeleton + 측정 관절 강조]
    MP --> PV[임시 각도 미리보기\njoint-angle.ts]
    MP --> COL[좌표 수집·배치 업로드]
  end
  COL -->|좌표 배치\n영상 없음| API[NestJS API]
  API --> S3[(RustFS\n좌표 chunk)]
  API -->|분석 요청 202| JOB[(AIJob + Outbox)]
  JOB --> Q[[BullMQ]]
  Q --> W[Worker]
  W -->|정의 스냅샷·기준·chunk 참조\n내부 Token| AI[FastAPI\nexercise-motion-analysis]
  AI -->|chunk 다운로드·SHA-256| S3
  AI --> W
  W -->|시계열 gzip·SHA-256| S3
  W --> DB[(PostgreSQL\nanalysis_results)]
  API --> UI[결과 화면\n그래프 A~F·반복 목록·DTW]
```

## 책임 분리

| 계층 | 책임 | 하지 않는 일 |
|---|---|---|
| 브라우저 | 카메라·추론·좌표 기록, 운동/측면/방향 선택, **임시** 각도 표시 | 반복 수·결과 저장·수치 전송 |
| NestJS | 세션·동의·권한, 분석 정의/기준 결정(서버), 작업 생성(중복 방지·409), 결과 검증·저장, 검토·공개·비교 | 각도 계산 |
| Worker | 실행 직전 재검증(동의·기준 폐기·정의 해시), FastAPI 호출, 계약 검증, 시계열 업로드, 트랜잭션 저장 | 출처 변경(CLIENT_MODEL 유지) |
| FastAPI | 각도·시계열·반복·DTW·품질 계산(결정적) | 사용자 JWT·비밀번호 수신 |

## 데이터 모델(STEP 10 Migration)

- `exercise_analysis_definitions` — 운동 버전별 분석 정의(불변, 새 버전 생성 시 이전 버전 `retired_at`)·`configuration_hash`·`threshold_source`
- `exercise_reference_motions` — 기준 각도 곡선(불변 버전, `checksum`, `source`, `approval_status`)
- `motion_sessions.analyzed_body_side`(+ 기존 `exercise_template_id`, `capture_view`)
- `analysis_results` 추가 컬럼: `exercise_type`, `analyzed_body_side`, `exercise_definition_id`, `reference_motion_id`, `time_series_object_key/sha256/size_bytes`
- 감사 액션: 정의 생성·기준 생성/폐기·검토·공개·조회

## 서버가 결정하는 값

환자·기관·좌표 출처(`CLIENT_MODEL`)·분석 정의·기준 동작은 클라이언트가 지정할 수 없다. 클라이언트는 세션 생성 시 운동(`exerciseTemplateId`)·측면(`analyzedBodySide`)·촬영 방향(`captureView`)만 선택하며, 서버는 사용 중 정의가 그 조합을 지원하는지 검증한다.

## 화면

- `/patient/analysis/exercise`, `/therapist/patients/[id]/analysis/exercise` — 기존 `PoseCaptureReal`에 `mode="exercise"`를 추가해 동의·카메라·기록 구성 요소를 재사용(복제 없음)
- 결과 패널: 그래프 A(각도 원본/평활 + 반복 음영) · B(각속도) · C(반복별 범위) · D(반복 시간) · E(기준 vs 관찰, DTW 표) · F(관찰 품질), 반복 목록, 한계·품질 사유, 직전 결과 비교, 치료사 검토·공개
