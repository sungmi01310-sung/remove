# STEP 11 운동 분류 데이터셋 폴더

| 폴더 | 내용 | Git |
|---|---|---|
| `local/<version>/recordings/` | Recording(gzip JSON, STEP 08 좌표 형식) | **커밋 금지** |
| `local/imports/` | 영상·브라우저 Import 결과(검토 전) | **커밋 금지** |
| `manifests/<version>.json` | Dataset Manifest(샘플 목록·체크섬·분포) | Synthetic(`syn-*`)만 커밋 |
| `splits/<version>-split.json` | 참여자 단위 Split Manifest | Synthetic(`syn-*`)만 커밋 |

- 원본 영상은 이 폴더에 두지 않고 개발자 로컬에서만 처리한다(서버 전송·저장 없음).
- 실제 사람 데이터는 모델 학습용 **별도 동의**(consentReference) 또는 **라이선스**(licenseReference)가 있어야 Import된다.
  STEP 08 카메라·좌표 저장 동의는 학습 동의가 아니다.
- 생성·검증·분할 명령은 `docs/79-model-training-pipeline.md` 참고.
