# 78. PyTorch LSTM·1D CNN 모델

## 왜 시계열 모델인가

한 프레임만 보면 "팔꿈치를 굽힌 자세"와 "팔꿈치 굽힘·폄 운동"을 구분할 수 없다. 운동 종류는 4초 동안 **어떤 관절 각도가 어떤 순서로 반복해서 바뀌는지**로 드러난다. 그래서 입력은 `[B, T=40, F=78]` Window이고, 모델은 시간 순서 정보를 사용해야 한다.

## RNN → LSTM 원리

일반 RNN: `h_t = tanh(W_x x_t + W_h h_{t−1} + b)`. 같은 가중치로 시점을 따라가며 은닉 상태 h에 과거를 요약한다. 그러나 역전파 시 `∂h_t/∂h_{t−k}`가 W_h를 k번 곱한 형태라 기울기가 소실·폭발해 긴 의존성을 배우기 어렵다.

LSTM은 **Cell State** c_t라는 "덧셈으로 전달되는 기억 통로"와 3개의 게이트를 둔다.

```
f_t = σ(W_f [h_{t−1}, x_t] + b_f)        Forget Gate: 이전 기억을 얼마나 유지할지
i_t = σ(W_i [h_{t−1}, x_t] + b_i)        Input Gate: 새 정보를 얼마나 쓸지
c̃_t = tanh(W_c [h_{t−1}, x_t] + b_c)    후보 기억
c_t = f_t ⊙ c_{t−1} + i_t ⊙ c̃_t          Cell State 갱신(덧셈 → 기울기가 잘 흐름)
o_t = σ(W_o [h_{t−1}, x_t] + b_o)        Output Gate: 기억 중 무엇을 내보낼지
h_t = o_t ⊙ tanh(c_t)                    Hidden State(이 시점의 출력)
```

c_t가 곱셈 대신 덧셈으로 이어지므로 f_t≈1이면 기울기가 거의 그대로 전달되어 장기 의존성을 학습할 수 있다. 반복 동작의 "올림 → 유지 → 내림" 순서처럼 수십 시점에 걸친 패턴을 h에 요약하기 좋다.

**구현 구분**: 게이트·셀 연산은 PyTorch `nn.LSTM`을 사용했다(직접 구현하지 않음). 직접 구현한 것은 입력 Projection·마지막 유효 시점 추출(`pack_padded_sequence`)·분류 Head·학습 루프·Feature·데이터 파이프라인이다.

## ExerciseLSTMClassifier

```mermaid
flowchart LR
  X["[B,40,78]"] --> P[Linear 78→64 + ReLU] --> L1[LSTM 64→64] --> L2[LSTM 64→64<br/>dropout 0.2] --> H["h_n(마지막 유효 시점)"] --> F[Linear 64→64 + ReLU] --> D[Dropout 0.2] --> O["Linear 64→5 → Logits"]
```

- 단방향(실시간 확장 고려), batch_first, 2층. `pack_padded_sequence(lengths, enforce_sorted=False)`로 Padding을 건너뛰고 마지막 층 `h_n[-1]`(각 시퀀스의 마지막 **유효** 시점)을 쓴다 — 큰 값의 Padding을 붙여도 Logits가 같음(테스트)
- 출력은 Softmax 전 Raw Logits(CrossEntropyLoss에 Softmax 중복 적용 없음). 파라미터 76,101개(FULL)

## ExerciseCNN1DClassifier(비교 모델 · 서빙 선택)

```mermaid
flowchart LR
  X["[B,40,78]"] --> T["Transpose [B,78,40]"] --> C1[Conv1d 78→64 k5 + ReLU] --> C2[Conv1d 64→128 k5 + ReLU] --> MP[Masked Temporal Mean Pooling] --> D[Dropout 0.2] --> O["Linear 128→5 → Logits"]
```

Padding 시점은 입력을 0으로 두고 Pooling에서 제외한다(유효 시점 평균). 파라미터 66,757개. 지역적 시간 패턴(k=5, 0.5초)을 두 층으로 넓힌다.

## 한계

- 4초 고정 Window — 더 느린 반복은 한 Window에 다 들어오지 않을 수 있다. 운동 구간 자동 분할(Segmentation) 모델이 아니다
- 2D 투영 좌표 기반 — 카메라 각도·가림에 민감(측면 정확도 0.73 vs 정면 0.95, 문서 80)
- Synthetic 데이터로만 학습 — 실제 사람의 움직임 다양성·MediaPipe 잡음 분포를 반영하지 못한다
- Softmax 점수는 학습하지 않은 동작에도 높게 나올 수 있다(Unknown 오수용 42%, 문서 80)
