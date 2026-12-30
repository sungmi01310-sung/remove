# 66. 관절 각도 알고리즘

## 좌표

STEP 08 normalized 좌표(x_n, y_n ∈ [0,1], 원점 좌상단)를 **프레임별** 폭 W·높이 H로 정사각 픽셀 Cartesian 좌표로 바꾼다.

```
X = x_n · W
Y = −y_n · H          (위쪽 +)
```

정규화 좌표 그대로 각도를 계산하면 16:9 화면에서 수평·수직 축척이 달라 각도가 왜곡된다(프론트 테스트 「종횡비 보정」에서 확인). 화면 거울 표시는 측정에 쓰지 않는다.

## 내부각

꼭짓점 B, 벡터 u = A − B, v = C − B:

```
θ_interior = atan2(|u × v|, u · v)   [0°, 180°]
```

- `arccos(u·v/|u||v|)`는 0°·180° 근처에서 수치 오차가 크다 → atan2 사용(테스트에서 arccos와 1e-9 일치 확인, clamp 포함)
- |u| 또는 |v| < `minVectorLengthRatio · min(W, H)`(데모 0.02) → `SHORT_VECTOR`(측정 불가)
- Primary Metric: 팔꿈치·무릎 = `180 − θ_interior`(굽힘 추정값, 펴면 0°), 팔 옆으로 들기 = `θ_interior`(엉덩이–어깨–팔꿈치)

## 측정 불가 사유(우선순위)

`NO_POSE` > `MISSING_LANDMARKS` > `INVALID_COORDINATE` > `LOW_VISIBILITY`(visibility·presence < 0.5, 값이 null이면 미적용) > `OUT_OF_FRAME` > `SHORT_VECTOR`. 측정 불가는 NaN이며 0으로 채우지 않는다.

## 구현

- Python: `app/analysis/exercise/joint_angles.py` — 스칼라 정의, NumPy 벡터화(`v_interior_angle`), 루프 참조 구현(동일성 테스트·벤치마크)
- TypeScript(임시 미리보기): `apps/frontend/src/features/pose-estimation/utils/joint-angle.ts` — 같은 식·같은 사유 우선순위

## TS/Python parity

`scripts/export_angle_parity_fixture.py`가 고정 seed 합성 좌표(운동 3 × 측면 2 × 사례 15 = 90개: 무작위 자세·4가지 종횡비·거의 일직선/접힘·visibility null·저가시성·화면 밖·짧은 벡터·미검출)를 서버 `compute_joint_angles`로 계산해 `packages/shared-types/contracts/fixtures/exercise-angle-parity.json`에 저장한다.

- Python 테스트: Fixture가 최신인지(`--check`), 스칼라 정의로 다시 계산한 값과 1e-9 일치
- 프론트 테스트(`tests/exercise.test.tsx`): TS 모듈이 90개 사례 모두 같은 사유·각도(허용 오차 1e-9)

## 한계(결과 `limitations`에 항상 포함)

추정 좌표의 2D 투영 각도 · 원근/카메라 각도 영향 · 가림 영향 · 각도계 측정값 아님 · 촬영 방향 완전 검증 불가 · (팔 들기) 임상 어깨 외전 각도 아님.
