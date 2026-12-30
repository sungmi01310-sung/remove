# 80. 모델 평가·실험 결과

> **모든 수치는 Synthetic 데이터(syn-v0.1.0)에서 측정한 값이다. 실제 사람 운동 분류 성능이 아니다.**
> 출처: CI ML Training 실행 52660128001·52663944956(두 실행 수치 동일) — `docs/assets/step11/experiments/summary.json`, `evaluation-selected.json`

## 평가 원칙

- Split: 참여자 단위(Train 28 · Validation 6 · Test 6명). Leakage 검사 12항목 모두 0
- 모델 선택·Early Stopping·Scheduler·Temperature·판정 기준은 Validation만, **Test는 선택이 끝난 뒤 1회**
- 주 비교 지표: Macro F1(클래스 불균형 — Accuracy만으로 선택하지 않음). zero_division=0, Support 0 클래스는 `missingClasses`로 표시(이번 Test는 없음)

## 실험 비교(Window 단위)

| 실험 | 모델 | Feature | Val Macro F1 | Test Macro F1 | Test Acc | 파라미터 | 모델 크기 | 학습 시간 | 추론 ms/Window |
|---|---|---|---|---|---|---|---|---|---|
| EXP01 | Dummy(최빈) | 요약 통계 | 0.085 | 0.087 | 0.276 | — | 0.5 KB | 0.004 s | 0.0004 |
| EXP02 | **Random Forest** | 요약 통계 102 | **0.948** | **0.918** | **0.917** | — | 3.4 MB | 1.43 s | 0.093 |
| EXP03 | LSTM | COORDS 24 | 0.768 | 0.711 | 0.696 | 72,645 | 288 KB | 13.1 s | 0.069 |
| EXP03b | LSTM | ANGLES 6 | 0.842 | 0.770 | 0.768 | 71,493 | 283 KB | 21.3 s | 0.065 |
| EXP04 | LSTM | COORDS_ANGLES 30 | 0.873 | 0.661 | 0.652 | 73,029 | 289 KB | 18.9 s | 0.066 |
| EXP05 | LSTM | FULL 78 | 0.906 | 0.800 | 0.796 | 76,101 | 301 KB | 14.7 s | 0.074 |
| EXP06 | **1D CNN**(서빙 선택) | FULL 78 | 0.913 | 0.829 | 0.823 | 66,757 | 263 KB | 5.5 s | 0.052 |

- **Random Forest Baseline이 모든 딥러닝 모델보다 좋았다.** 요약 통계(각도 범위·각속도·관절 변위)만으로도 Synthetic 동작이 잘 구분되기 때문으로 보이며, 딥러닝이 항상 낫다고 가정하지 않는다. 서빙 엔진은 PyTorch 모델만 지원하므로 Validation 기준 최고 PyTorch 모델(1D CNN)을 패키징했다(RF 서빙은 하지 않음 — 향후 검토).
- 1D CNN이 LSTM(FULL)보다 Test·학습 시간·추론 시간·크기 모두 유리했다.

## 선택 모델(EXP06 1D CNN) Test 상세

| 클래스 | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| 팔꿈치 굽힘·폄 | 0.844 | 0.794 | 0.818 | 34 |
| 무릎 굽힘·폄 | 0.703 | 0.867 | 0.776 | 30 |
| 팔 옆으로 들기 | 0.871 | 0.900 | 0.885 | 30 |
| 정지·준비 | 0.765 | 0.780 | 0.772 | 50 |
| 기타 움직임 | 1.000 | 0.811 | 0.896 | 37 |

Accuracy 0.823 · Macro F1 0.829 · Weighted F1 0.825.

혼동 행렬(Window, 행=실제·열=예측; 순서 팔꿈치·무릎·옆들기·정지·기타) — ![confusion](assets/step11/experiments/confusion-matrix-test-normalized.png)

```
팔꿈치 [27, 4, 0, 3, 0]
무릎   [ 0,26, 0, 4, 0]
옆들기 [ 1, 0,27, 2, 0]
정지   [ 0, 7, 4,39, 0]
기타   [ 4, 0, 0, 3,30]
```

**자주 혼동된 쌍과 가능한 원인(실패 사례 생략 없음)**
- 정지 → 무릎(7): 무릎 펴기 녹화는 모두 앉은 자세이고, 앉아서 쉬는 정지 녹화와 반복 사이 휴식 구간의 모양이 같다. 4초 Window가 반복의 휴식 구간을 많이 포함하면 구분 단서가 약하다
- 정지 → 옆들기(4)·팔꿈치 → 정지(3): 진폭이 작은 참여자 프로필(진폭 0.85배)·측면 촬영에서 반대쪽 팔이 가려진 경우
- 팔꿈치 → 무릎(4): 앉은 자세 팔꿈치 운동(손을 허벅지 근처) — 좌표 속도 패턴이 비슷
- 기타 → 팔꿈치(4): 앞으로 뻗기(팔 굴곡) 녹화 일부
- 계약 Fixture 생성 시 정면 「팔 옆으로 들기」 Synthetic 녹화가 **OTHER_MOTION(점수 0.874)으로 확정** 판정됐다 — 높은 점수의 오분류 사례(Fixture에 그대로 보존)

## 단위별 평가

| 단위 | 결과 |
|---|---|
| Window | Acc 0.823 · Macro F1 0.829 (n=181) |
| Recording(품질 통과 Window 평균 확률 → 최고 클래스, 사전 고정) | Acc 0.867 · Macro F1 0.867 (n=60) |
| 참여자별 Acc | 0.548 ~ 1.000 (표준편차 0.149, 6명) — 한 참여자(SYN-P012)에서 크게 떨어짐 |
| 촬영 방향 | 정면 0.949(n=78) · 왼쪽 측면 0.727(n=55) · 오른쪽 측면 0.729(n=48) |

측면 촬영 성능이 크게 낮다 — 반대쪽 관절 가시성 저하로 Mask된 Feature가 많기 때문으로 보인다. 6명·60개 녹화로는 신뢰구간·일반화를 주장하지 않는다.

## Overfitting

![learning](assets/step11/experiments/learning-curves-selected.png)

| 실험 | 최대 (Train − Val) Macro F1 | 마지막 Epoch 차이 | Best Epoch / 종료 |
|---|---|---|---|
| EXP03 LSTM COORDS | 0.215 | 0.215 | 12 / 19 |
| EXP04 LSTM COORDS_ANGLES | 0.172 | 0.172 | 19 / 26 |
| EXP05 LSTM FULL | 0.206 | 0.101 | 13 / 20 |
| EXP06 1D CNN | 0.099 | 0.083 | 5 / 12 |

Validation과 Test 사이 차이도 크다(EXP04: 0.873 → 0.661). 높은 Synthetic 성능만으로 Overfitting이 없다고 결론 내리지 않는다 — 새로운 사람·실제 MediaPipe 잡음에서는 성능이 더 떨어질 가능성이 높다.

## 점수 보정(Temperature Scaling, Validation NLL 최소화)

T = 1.024. Test: ECE 0.0859 → 0.0839, NLL 0.4964 → 0.4918, Brier 0.2675 → 0.2661(보정 효과 작음). Reliability: ![rel](assets/step11/experiments/reliability-diagram-test.png)

## 판정 기준·Unknown(미지원 동작)

- Validation에서 수용 예측 정확도 ≥ 0.95를 만족하며 Coverage 최대인 기준: top-1 ≥ 0.40, 1·2위 차이 ≥ 0.30(UNKNOWN: top-1 < 0.40) — 임상 기준 아님
- Test: Coverage 0.878 · 수용 예측 정확도 0.862(Validation 목표 0.95에 못 미침) · 알려진 동작 거부율 0.122
- **학습 제외 동작**(Test 참여자의 팔 돌리기·고관절 외전·점핑잭, 26 Window): 운동·정지로 오수용 **42.3%**, 기타로 수용 34.6%, 거부 23.1%. 예측 분포: 정지 10·기타 10·옆들기 6. Softmax Threshold만으로는 미지원 동작을 걸러내지 못한다(손 흔들기는 Test 참여자 배정상 평가에 포함되지 않음)

Coverage·오류 곡선: ![cov](assets/step11/experiments/coverage-curve-test.png)

## 재현성

같은 설정 재학습: 가중치 동일, Validation Logit 최대 차 0. 서로 다른 CI 실행 2회(다른 러너)에서도 선택 모델 가중치 SHA-256 `3182ac2b…` 동일.

## 실제 사람 데이터 평가

**미수행(UNVERIFIED).** 동의받은 개발 참여자 데이터·라이선스를 확인한 공개 데이터셋을 확보하지 못했다. 수집·Import·조립·학습 절차(문서 76·79)는 준비되어 있다. 참여자 1명뿐이면 참여자 독립 평가가 불가능하다고 기록한다.
