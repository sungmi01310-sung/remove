# datasets — 데이터·모델 파일 관리 정책

> 이 디렉터리에는 **데이터 카드·분할 목록·메타데이터만** 커밋한다. 원본 영상·음성·개인정보가 포함될 수 있는 파일은 GitHub에 올리지 않는다.

## 디렉터리 규칙

| 경로 | Git | 용도 |
|---|---|---|
| `datasets/README.md` | 커밋 | 이 정책 문서 |
| `datasets/sample/` | 커밋 | **승인된 공개·합성 샘플만** (출처·라이선스를 함께 기록). 실제 사람의 영상·음성은 넣지 않는다 |
| `datasets/<dataset-id>/DATA_CARD.md` | 커밋 | 수집 목적, 참여자 수(실측), 동의 방식, 라벨링 방법, 분할 방식, 한계 (docs/09 §2.2) |
| `datasets/<dataset-id>/splits/*.csv` | 커밋 | 피험자 단위 분할 목록(식별자는 가명 ID) |
| `datasets/raw/` | **제외** | 원본 영상·음성 (동의 데이터) |
| `datasets/private/` | **제외** | 개인정보가 포함될 수 있는 모든 자료 |
| `datasets/interim/`, `datasets/processed/` | **제외** | 랜드마크 추출 결과, 학습용 텐서(.npz 등) |

`.gitignore`는 위 제외 경로와 `*.mp4 *.mov *.webm *.m4a *.wav *.mp3`(단, `datasets/sample/` 예외)를 무시한다.

## 모델 파일 정책

- `*.pt`, `*.pth`, `*.onnx`, `*.ckpt`, `*.safetensors`, `*.task`, `model-artifacts/`, `apps/ai-server/app/models/artifacts/` 는 Git에서 제외한다.
- 학습 모델은 버전·지표·데이터셋 버전·커밋 SHA를 `ModelVersion`(docs/05)과 모델 카드로 관리하고, 아티팩트는 Object Storage(로컬 S3 호환 저장소 / AWS S3)에 둔다. Git LFS 사용 여부는 STEP 11에서 결정한다.
- MediaPipe `.task` 모델처럼 공개 사전학습 모델은 다운로드 스크립트로 받으며, 저장소에 바이너리를 커밋하지 않는다(STEP 08).

## 개인정보 원칙 (docs/08)

1. 실제 환자 데이터는 수집하지 않는다. 학습·평가 데이터는 **동의서를 받은 테스트 데이터** 또는 **라이선스가 확인된 공개 데이터**만 사용한다.
2. 파일명·경로에 실명·연락처 등 식별정보를 쓰지 않는다(가명 ID 사용).
3. 동의 철회 시 원본과 파생 데이터(랜드마크·텐서)를 함께 삭제하고 DATA_CARD에 기록한다.
4. 커밋 전 `git status`로 미디어·대용량 파일이 포함되지 않았는지 확인한다.
