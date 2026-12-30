# 76. 학습 데이터셋 설계

## 데이터 출처 구분

| source | 의미 | 필수 참조 | 현재 사용 |
|---|---|---|---|
| CONSENTED_DEMO | 모델 학습에 **별도 동의**한 개발 참여자 | consentReference | 없음 |
| LICENSED_PUBLIC_DATASET | 라이선스·사용 범위를 확인한 공개 데이터 | licenseReference(이름·버전·라이선스·배포 조건·체크섬) | 없음(영상 Import 기능 테스트에 MediaPipe 공식 테스트 이미지만) |
| SYNTHETIC | 수학적 골격 생성기 | — | **syn-v0.1.0** |

- 실제 환자 진료 데이터·재활 기록은 학습에 쓰지 않는다. STEP 08 카메라·좌표 저장 동의는 학습 동의가 아니다(Import 도구가 참조 없으면 거부).
- 공개 영상(YouTube 등)이 있다는 것과 학습 권한이 있다는 것은 다르다 — 무단 수집하지 않는다.
- 일반 환자 분석 결과를 학습 데이터셋에 자동 편입하는 경로가 없다.

## 수집·Import 도구

| 방법 | 도구 | 비고 |
|---|---|---|
| A. 로컬 영상 | `cli dataset:import-video` → `importers.import_video` | OpenCV 디코딩, 프레임별 실제 타임스탬프(가변 FPS), STEP 08 모델(FULL, SHA-256) VIDEO 모드 추론, 미검출 프레임은 `normalized=null`. 원본 영상은 개발자 PC에만(서버 전송 없음) |
| B. 브라우저 | 관리자 `/admin/developer/dataset-capture`(`NEXT_PUBLIC_ENABLE_DEV_DATASET_CAPTURE=1` 빌드에서만) → JSON 파일 → `cli dataset:import-landmarks` | 환자 화면과 분리, 서버 전송 없음, 가명 ID·학습 동의 ID 입력, 동작 시작·끝 표시 |
| 조립 | `cli dataset:assemble --version real-v0.1.0 --inputs datasets/local/imports` | 검증 통과 Recording → 새 버전 Manifest |

Recording 필수 메타데이터: sampleId, pseudonymousParticipantId, recordingId, parentSampleId, source, label, bodySide, captureView, captureProtocol, captureTimestamp, recordingDurationMs, frameCount, effectiveFps, modelName, modelVersion, consentReference, licenseReference, artifactChecksum(좌표 canonical JSON SHA-256). 이름·이메일·전화·환자/사용자/기관 ID·지정 운동 같은 필드는 검증에서 거부한다.

## Manifest·버전 관리

`apps/ai-server/datasets/manifests/<version>.json`: datasetVersion, schemaVersion, featureVersion, generator, sources, classMapping(+hash), participantCount, recordingCount, unknownEvalRecordingCount, sampleCount, source/class/subtype/captureView 분포, poseModelVersions, preprocessingConfig, splitManifestHash, **contentChecksum**(샘플 목록), samples[](파일 SHA-256·artifactChecksum), checksum.

- 같은 버전 폴더가 있으면 생성 거부(새 버전 발급). 학습 전 `load_manifest`가 파일 SHA-256·contentChecksum·중복(sampleId·artifactChecksum)을 다시 검증한다.
- `datasets/local`(좌표)·실데이터 Manifest는 `.gitignore`. 공개 저장소에는 Synthetic(`syn-*`) Manifest·Split만 커밋한다.

## Synthetic Generator(syn-v0.1.0, seed 20270110)

관절 연결 3D 골격(골반→몸통→어깨→팔 / 엉덩이→다리)을 회전시켜 카메라로 투영한다(상수 배열 아님).

- 참여자 프로필 40명: 키 1.5~1.9, 신체 비율 ±8%, 속도 0.75~1.3배, 진폭 0.85~1.1배, 흔들림
- 동작: 팔꿈치 굽힘(좌·우·양쪽, 서기/앉기), 무릎 펴기(앉기), 팔 옆으로 들기(좌·우·양쪽), 정지(서기·앉기), 기타(제자리 걷기·몸통 비틀기·옆구리 굽히기·앞으로 뻗기·스쿼트)
- 미지원(Unknown 평가 전용, 학습 제외): 팔 돌리기·점핑잭·고관절 외전·손 흔들기
- 반복마다 주기 ±15%, 시작 위상·유지 시간 무작위, 시작 1~2.5초·끝 1~2초 준비 구간
- 카메라: 정면/좌측면/우측면을 **클래스와 무관하게 순환** 배정(촬영 방향이 정답 단서가 되지 않게), yaw ±15°, roll ±3°, 거리·화면 크기(4종)·위치, 픽셀 잡음 0.5~3px, 측면 반대쪽 관절 가시성 0.25~0.75
- 기록: 15/24/30 FPS ± 15% 지터, 1% 프레임 누락, 30% 녹화에 0.1~0.4초 미검출

## 실제 수량(syn-v0.1.0)

| 항목 | Train | Validation | Test |
|---|---|---|---|
| 참여자 | 28 | 6 | 6 |
| Recording(원본) | 280 | 60 | 60 |
| Window(4초, 품질 통과) | 1,693(원본+증강 1벌) | 193 | 181 |
| Unknown 평가 Window | — | — | 26(Test 참여자의 미지원 동작 6개 녹화) |
| 제외 Window(Transition) | 554 | 58 | 56 |

참여자 수·원본 녹화 수·Window 수는 다르다 — Window는 한 녹화에서 2초 간격으로 여러 개 만들어진다.

## Split·Leakage 방지

순서: Manifest → **참여자 단위 Split**(seed 20270111, 70/15/15, Train에 5개 클래스 모두 포함될 때까지 재시도) → Split별 Sequence → Train만 Augmentation → Train으로 Normalizer fit → Validation/Test에는 적용만.

자동 검사(`split.check_leakage`, 충돌 시 학습 중단): Train/Val/Test 사이 참여자·Recording·Parent Sample·원본 체크섬 교집합 0, Unknown 샘플은 Test 참여자만, 한 샘플이 두 Split에 없음, Split Manifest 해시·데이터셋 내용 일치. 증강 파생은 원본 그룹 키 유지(테스트). Recording 요약 Feature 거리로 가까운 중복 후보도 검사(syn-v0.1.0: 0건).
참여자 3명 미만이면 참여자 독립 Split을 거부하고, `--allow-recording-level`일 때만 Recording 단위로 나누며 `participantIndependent=false`로 기록한다.

## Augmentation(Train 전용, 설정 파일 확률·강도·seed)

좌표 잡음(2px)·시간 배율(±15%)·평행 이동(±5%)·균일 배율(±10%)·짧은 프레임 누락(≤3)·시작 잘라내기(≤1초)·좌우 반전(좌우 Landmark 교환 + bodySide·captureView 교환)·회전(±5°). **좌표 공간에서 변형한 뒤 각도·속도를 처음부터 다시 계산**한다(Feature 불일치 방지). Validation·Test에는 적용하지 않는다(`build_split`이 거부).

## 개발 데이터 철회

참여자가 철회하면 해당 Recording을 `datasets/local`에서 삭제하고 새 데이터셋 버전을 발급해 재학습한 모델로 교체한다. 이미 학습된 모델에서 특정 개인 데이터의 영향을 즉시 완전히 제거할 수는 없다 — 그 데이터로 학습한 모델 버전은 DEPRECATED로 바꾸고 재학습 버전으로 대체한다.
