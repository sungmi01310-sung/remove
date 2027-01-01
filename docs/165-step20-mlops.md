# STEP 20 — 실험 기록, 모델 교체, 모니터링

이 문서는 모델을 새로 학습해 서비스에 올리거나 운영 상태를 볼 개발자를 위한 것이다. 평가 방법은 [162](162-step20-evaluation-framework.md)에 있다.

## 1. 모델이 서비스에 올라가는 순서

```mermaid
flowchart LR
  T[학습] --> P[모델 묶음<br/>가중치·설정·체크섬]
  P --> E[평가 결과 파일]
  E --> G{승격 기준}
  G -- 통과 --> A[current로 지정]
  G -- 탈락 --> X[그대로 둠]
  A -- 문제 발생 --> B[previous로 되돌리기]
```

서비스가 읽는 목록은 `models/exercise_classification/registry.json` 하나다. MLflow는 비교 화면일 뿐이고 배포를 정하지 않는다.

## 2. 승격 기준

기준은 [gate_criteria.json](../apps/ai-server/evaluation/mlops/gate_criteria.json)에 있다. 기준 모델과 후보를 같은 자료로 잰 결과 파일만 비교하며, 수치를 손으로 넣는 방법은 없다.

| 확인 | 기준 |
|---|---|
| 시험 조건 | 같은 데이터, 같은 분할 |
| 누수 | 모든 누수 검사 0건 |
| Macro F1 | 이전보다 0.01 넘게 떨어지지 않음 |
| Balanced accuracy | 이전보다 0.02 넘게 떨어지지 않음 |
| 보정 오차 | 0.1 이하 |
| 모르는 동작을 아는 운동으로 답한 비율 | 이전보다 0.02 넘게 늘지 않음 |
| 아는 운동을 보류한 비율 | 0.25 이하 |
| 좌표 잡음 4px에서 Macro F1 | 이전보다 0.03 넘게 떨어지지 않음 |

v0.2.0은 8개를 모두 통과했다. 다만 이 기준은 v0.2.0의 시험 결과를 본 뒤에 적었다. 다음 후보부터 사전 기준이 된다.

**기준을 통과해도 실험 단계 표시는 풀리지 않는다.** 합성 자료로만 학습한 모델을 정식 모델로 바꾸려 하면 코드가 막는다.

## 3. 되돌리기

실제 레지스트리에서 v0.2.0 지정, v0.1.0으로 되돌리기, v0.2.0 재지정을 차례로 실행했고 기록이 레지스트리에 남아 있다. 바꾸기 전에 모델 파일의 체크섬을 확인하며, 중간에 끊겨도 이전 목록이 남는다.

```bash
python -m training.exercise_classification.cli model:gate --model-id <모델 ID>
python -m training.exercise_classification.cli model:activate --model-id <모델 ID>   # 기준을 통과해야 바뀐다
python -m training.exercise_classification.cli model:rollback
```

- 지금 값: current `v0.2.0`, previous `v0.1.0`
- v0.1.0에는 ONNX 파일이 없다. ONNX 실행기를 켠 서버는 되돌리기 전에 실행기를 `PYTORCH`로 바꿔야 한다. 그래서 기본값은 `PYTORCH`다.

## 4. MLflow

결과 파일을 로컬 MLflow에 옮겨 적는다. 서비스의 패키지를 바꾸지 않도록 별도 가상환경을 쓴다.

```bash
cd apps/ai-server
python -m venv .venv-mlflow && .venv-mlflow/Scripts/pip install mlflow==3.19.0
.venv-mlflow/Scripts/python evaluation/mlops/mlflow_sink.py
```

- 숫자, 설정, 결과 파일만 올린다. 전사문, 프롬프트, 음성, 모델 파일은 올리지 않는다.
- 저장소는 이 PC의 SQLite다. 원격 주소는 받지 않는다. 사용 통계 전송은 껐다.

화면은 이 PC에서만 열리게 띄운다.

```bash
MLFLOW_DISABLE_TELEMETRY=true .venv-mlflow/Scripts/python -m mlflow server --backend-store-uri sqlite:///.mlflow/mlflow.db --host 127.0.0.1 --port 15500
```

2027-01-01 기준 실험 11개에 실행 199건이 있다.

![운동 분류 실행 52건](assets/step20/mlflow/mlflow-classification-runs.png)

[실험 전체 목록 화면](assets/step20/mlflow/mlflow-experiments.png)

## 5. 모니터링

```bash
# 루트 .env에 GRAFANA_ADMIN_PASSWORD를 무작위 값으로 넣은 뒤
docker compose --profile observability up -d
```

Prometheus와 Grafana는 `127.0.0.1`에만 열린다. Grafana는 로그인해야 볼 수 있고, 비밀번호가 비어 있으면 시작하지 않는다. 대시보드는 [저장소의 JSON](../infra/grafana/dashboards)에서 자동으로 만들어진다.

![운영 현황 대시보드](assets/step20/monitoring/grafana-overview.png)

API 서버 2대와 AI 서버 1대에 실제 부하를 주고 찍은 화면이다. 로그인하지 않은 요청이 401로 거부되는 것도 확인했다. `No data`인 칸은 그때 실행하지 않은 기능(작업 처리, LLM, 음성 인식)이다.

지표에는 환자, 사용자, 작업의 번호를 넣지 않는다.

## 6. CI

| 언제 | 무엇 |
|---|---|
| Push와 Pull Request | 단위·통합 시험, 작은 평가 점검(`evaluation.smoke`), 화면용 요약이 결과 파일과 같은지 |
| 손으로 실행 | [AI Evaluation](../.github/workflows/evaluation.yml): 자세, 반복, 보행, 코파일럿 규칙, 분류 속도 |
| 개발 PC에서만 | LLM, 실제 음성, 부하, 30분 연속 실행 |

GitHub 실행기의 시간과 개발 PC의 시간은 서로 비교하지 않는다.
