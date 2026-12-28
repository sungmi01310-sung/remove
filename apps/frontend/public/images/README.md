# public/images

실사 이미지를 넣는 위치입니다. **현재 이미지 파일은 없습니다** — 화면은 선 그림 일러스트(`components/brand/figure-illustration.tsx`)로 대체 표시됩니다.

- 필요한 이미지 목록·규격·사용 위치: [docs/19-image-assets.md](../../../../docs/19-image-assets.md)
- 이미지를 추가하면 `src/lib/image-assets.ts`의 해당 항목에 `src`·`width`·`height`·`license`·`credit`을 채웁니다.
- 라이선스가 확인된 이미지 또는 직접 촬영·제공한 이미지만 넣습니다. 실제 환자처럼 보이는 AI 생성 이미지는 사용하지 않습니다.
- 개인정보(얼굴이 식별되는 환자 사진 등)가 포함된 파일은 저장소에 올리지 않습니다.

| 폴더 | 용도 |
|---|---|
| brand/ | 로그인·회원가입 비주얼 |
| hero/ | 홈 Hero |
| rehabilitation/ | 치료 공간, 홈 재활 운동 |
| technology/ | 움직임 추적 장면 |
| posture/ | 전신 자세 측정 장면 |
| gait/ | 보행 촬영 장면 |
| consultation/ | 치료 상담 장면 |
| patients/ | 환자 앱 사용 장면 |
| therapist/ | 치료사 프로그램 사용 장면 |
