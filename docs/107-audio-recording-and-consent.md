# 107. 음성 녹음·동의·업로드·보관

## 동의 4종(기존 A–F와 별개)

브라우저의 마이크 권한은 **참여자 동의가 아니다**. 서버가 환자의 동의 기록을 따로 확인한다.

| 동의 | 의미 | 서버가 요구하는 동작 |
|---|---|---|
| `AUDIO_RECORDING` (A) | 상담 음성 녹음 | 녹음 생성, 업로드, 전사 요청 |
| `AUDIO_TRANSCRIPTION_PROCESSING` (B) | 우리 서버에서 음성 인식 처리 | 전사 요청, 결과 저장 |
| `AUDIO_STORAGE` (C) | 원본 음성 보관 | 녹음 생성, 업로드, 전사 요청, **재생** |
| `CONSULTATION_TRANSCRIPT_STORAGE` (D) | 전사 텍스트 보관 | 전사 요청, 결과 저장, **전사 열람·수정·확정** |

- 환자는 설정 화면(`/patient/settings`)의 음성 동의 패널에서 동의하거나 철회한다. 치료사 화면에는 상태만 보이고 바꿀 수 없다.
- 치료사는 녹음 전에 "참여자 전원이 녹음 사실을 알고 동의했음" 확인란을 체크해야 한다(`participantsConfirmed`).
- 녹음을 만들 때 동의 기록 ID 스냅샷(`consentSnapshot`)을 남긴다.
- 철회했을 때:
  - 음성 동의 중 하나라도 철회하면 진행 중인 TRANSCRIPTION 작업을 취소 요청한다. 늦게 온 결과는 저장하지 않는다(문서 106).
  - `AUDIO_STORAGE`를 철회하면 그 환자의 모든 녹음에 `deletionRequestedAt`을 설정한다. 이후 재생은 404, 전사 요청은 409이며, 원본 음성은 유지보수 작업이 삭제한다.

## 브라우저 녹음(`use-audio-recorder.ts`)

- 사용자가 "녹음 시작"을 누르기 전에는 `getUserMedia`를 부르지 않는다. 제약은 `{ audio: true, video: false }`다.
  - E2E 14a가 동의가 없으면 `getUserMedia` 호출이 0회임을 확인한다.
- MIME은 `MediaRecorder.isTypeSupported`로 `audio/webm;codecs=opus` → `audio/webm` → `audio/ogg;codecs=opus` → `audio/mp4` 순으로 고른다.
- `start(1000)`으로 1초마다 청크를 받는다. 일시정지와 재개를 지원하며, 경과 시간은 일시정지 구간을 빼고 계산한다.
  - 최대 시간(설정 `CONSULTATION_AUDIO_MAX_SECONDS`, 기본 900초)에 도달하면 자동 종료한다.
- 파형(`waveform.tsx`)은 Web Audio `AnalyserNode`의 실제 시간 영역 데이터를 그린다. 더미 파형은 없다. 음량으로 화자나 감정을 판단하지 않는다.
- 종료·취소·언마운트 때 `MediaStreamTrack.stop()`, `AudioContext.close()`, `URL.revokeObjectURL()`로 정리한다. 마이크가 켜진 채로 남지 않는다.
- 업로드 전에 Web Crypto로 SHA-256을 계산한다. 진행률은 XHR `upload.onprogress`의 실제 전송 바이트로 표시한다.

## 업로드와 서버 검증

| 단계 | 검사 |
|---|---|
| upload intent | 녹음 상태(CREATED/UPLOADING), 동의(A·C), MIME 허용 목록, 크기 ≤ `CONSULTATION_AUDIO_MAX_BYTES`(기본 50 MiB), 클라이언트 길이 ≤ 최대 시간 |
| 저장소 키 | 서버가 생성한 ID만 쓴다. 파일 이름·환자 이름·연락처·내용은 경로에 넣지 않는다. 비공개 버킷이다 |
| finalize | 크기와 SHA-256 일치 여부, 파일 앞부분 magic bytes와 선언 MIME의 일치 여부(webm·ogg·wav·flac·mp4·mpeg). 확장자와 Content-Type은 믿지 않는다 |
| FastAPI 디코딩 | PyAV로 컨테이너·코덱 허용 목록, 영상 스트림 거부, 오디오 스트림 정확히 1개, 선언 길이와 디코딩 샘플 수 상한을 검사한다(문서 109) |

- 외부 URL 내려받기와 Base64 JSON 업로드는 없다.
- `AUDIO_RECORDING` 용도의 파일은 일반 파일 다운로드 API로 받을 수 없다(`noGenericDownload`). 업로드도 THERAPIST만 할 수 있다.

## 재생

- 사전 서명 GET URL을 발급하지 않는다. 한 번 발급한 URL은 회수할 수 없기 때문이다.
- 재생은 `GET consultation-recordings/:id/audio`로 서버가 스트림을 전달한다. 매번 담당 관계와 `AUDIO_STORAGE` 동의를 확인하고, 감사 기록 `CONSULTATION_AUDIO_PLAYED`를 남긴다.
- ADMIN, 환자, 담당이 아닌 치료사는 404를 받는다(존재 여부를 노출하지 않음).

## 보관과 삭제

- 업로드를 완료하면 `audioRetentionUntil = 지금 + CONSULTATION_AUDIO_RETENTION_DAYS`(기본 30일)로 정한다.
  - 이 값은 개발용 기본값이다. **법적 보관 기간이 아니다**. 실제 운영 기간은 기관 정책과 법률 검토로 정해야 한다.
- 삭제 API(`DELETE consultation-recordings/:id`, 선택적으로 `includeTranscripts`)는 다음 순서로 처리한다.
  1. 새 접근 차단(`DELETION_REQUESTED`)
  2. 진행 중 작업 취소
  3. 저장소 객체(본 키·staging 키) 삭제
  4. MediaAsset `DELETED`
  5. 녹음 `DELETED`
  6. 감사 기록(메타데이터만)
- 유지보수 작업(`purgeConsultationAudio`)은 보관 만료 또는 삭제 요청 상태인 녹음의 원본 음성을 배치로 삭제한다. RUNNING이거나 취소 요청 중인 작업이 있는 녹음은 건너뛴다.
- **한계**: 저장소 버전 관리나 백업에 남은 사본까지 즉시 지워진다고 보장하지 않는다. 버킷 버전 관리·백업 정책에 따라 다르다.
