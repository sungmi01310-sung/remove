# 108. Whisper 모델 Registry

## 사용 모델

OpenAI Whisper(사전 학습, MIT)의 **CTranslate2 변환본**을 Hugging Face 공식 저장소 `Systran/faster-whisper-*`에서 받는다. 모두 **다국어 모델**이다. 영어 전용 `.en` 모델은 한국어 기본값으로 쓰지 않으며, 계약 스키마의 `modelId` 패턴(`^whisper-(tiny|base|small)$`)에서 거부된다.

| modelId | upstream | Revision(고정) | model.bin 크기 | model.bin SHA-256 |
|---|---|---|---|---|
| whisper-tiny | Systran/faster-whisper-tiny | `d90ca5fe260221311c53c58e660288d3deb8d356` | 75,538,270 B | `dcb76c65…e6d1` |
| whisper-base | Systran/faster-whisper-base | `ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66` | 145,217,532 B | `d01c3014…a6a9` |
| whisper-small | Systran/faster-whisper-small | `536b0662742c02347bc0e980a01041f333bce120` | 483,546,902 B | `3e305921…d671` |

- 파일 4종은 `config.json`, `model.bin`, `tokenizer.json`, `vocabulary.txt`이다. 모든 파일의 크기와 SHA-256 전체 값은 `scripts/stt-models.manifest.json`에 있다.
- `apps/ai-server/app/speech/model_manifest.json`은 이 Manifest의 사본이다. 두 파일이 같은지 테스트가 확인한다.
- shared-types `STT_MODEL_REVISIONS`도 Manifest와 같은지 테스트가 확인한다. 작업을 만들 때 Revision을 고정하고, FastAPI가 다르면 `MODEL_VERSION_MISMATCH`로 거부한다.
- medium/large는 평가하지 않았다. 개발 PC(CPU)와 CI 자원으로는 정당한 비교를 할 수 없었기 때문이다. "가장 큰 모델이 최선"이라고 가정하지 않았다(문서 112의 비교 결과 참고).
- 기본 모델: 서비스 기본값은 `whisper-small`(정확도 우선), CI는 `whisper-tiny`(속도)를 쓴다. 상태는 `PRETRAINED_MODEL / TECHNICAL_DEMO_ONLY`이며 임상 검증 완료가 아니다.

## 설치(`yarn setup:stt-models`)

```bash
yarn setup:stt-models                      # whisper-small
yarn setup:stt-models --models whisper-tiny,whisper-base,whisper-small
yarn setup:stt-models --check              # 이미 설치된 파일의 크기·SHA-256만 검사
```

- `https://huggingface.co/{upstream}/resolve/{revision}/{file}`에서 임시 파일로 받는다. 크기와 SHA-256이 일치할 때만 `apps/ai-server/models/stt/{modelId}/{revision}/`으로 옮긴다.
- 일치하지 않으면 실패하고 파일을 남기지 않는다.
- 모델 파일은 Git에 넣지 않는다(`.gitignore`: `apps/ai-server/models/stt/`).
- 실행 중에는 내려받지 않는다. `WhisperModel(..., local_files_only=True)`를 쓰므로 런타임은 네트워크에 의존하지 않는다.

## 런타임 검증(`model_registry.py`, `model_loader.py`)

| 오류 코드 | 조건 |
|---|---|
| `MODEL_NOT_REGISTERED` | Manifest에 없는 modelId |
| `MODEL_NOT_INSTALLED` | 파일 없음 |
| `MODEL_CHECKSUM_MISMATCH` | 크기 또는 SHA-256 불일치(검증 결과는 파일 크기·mtime 기준으로 Cache) |
| `STT_RUNTIME_UNAVAILABLE` | faster-whisper / ctranslate2를 import하지 못함 |
| `MODEL_DEVICE_UNAVAILABLE` | 요청한 장치(cuda) 없음 |
| `MODEL_LOAD_FAILED` | 그 밖의 적재 실패 |
| `MODEL_VERSION_MISMATCH` | 작업의 Revision ≠ 설치 Revision |

- `/health`의 엔진 상태는 활성화 여부, 등록·설치 여부, 런타임 import를 확인한다.
- 결과마다 다음 메타데이터를 남긴다.
  - 모델: `modelId`, `modelRevision`, `upstreamModelId`, `modelSize`, `device`, `computeType`
  - 런타임 버전: faster-whisper, ctranslate2, av, onnxruntime
  - 디코딩: `decodingConfig`, `decodingConfigHash`

## 라이선스

- OpenAI Whisper 가중치와 코드는 MIT다. Systran faster-whisper 변환본의 모델 카드도 MIT로 표기한다.
- faster-whisper(MIT), CTranslate2(MIT), PyAV(BSD-3-Clause, FFmpeg은 LGPL 빌드 휠), onnxruntime(MIT), Silero VAD(MIT, faster-whisper에 포함된 ONNX)
- 평가 도구 jiwer는 Apache-2.0이며 교차 검증에만 쓴다.
