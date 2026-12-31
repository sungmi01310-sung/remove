# 자세 측정 결과의 X-ray 스타일 화면

STEP 09 자세 측정 결과 맨 위에 요약 화면을 추가했다. 기존 표와 그래프는 그대로 있다.

![정면](assets/posture-xray/posture-xray-01-front.png)

## 표시하는 값

- 카드의 수치는 서버가 계산한 측정값(각도 °, 기준 길이 대비 비율 %)이다. 측정하지 못한 항목은 "측정 불가"로 표시한다.
- 재지 않는 값(길이 cm, 체중, 체지방률)과 정상 범위는 표시하지 않는다.
- ▲▼는 직전 결과와의 차이다. 비교할 수 없는 조건이면 숨긴다. 커지거나 작아진 것이 좋고 나쁨을 뜻하지 않아 색으로 구분하지 않는다.
- 아래 막대는 기록하는 동안 측정된 최솟값~최댓값이다.

## 골격 모형

실제 해부학 데이터로 만든 3D 뼈대를 three.js로 그린다([skeleton-scene.ts](../apps/frontend/src/features/posture-xray/skeleton-scene.ts)). 모든 사람에게 같은 표준 모형이며 화면에도 그렇게 적는다. 환자의 뼈나 체형을 촬영하거나 추정한 것이 아니다.

- 원본: BodyParts3D, © The Database Center for Life Science licensed under [CC Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). 이 표시는 라이선스 조건이라 화면에서 지우면 안 된다. 출처는 [BodyParts3D 배포 페이지](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html)다.
- 바꾼 점: 뼈, 연골, 피부만 골라 삼각형 수를 줄이고 축과 단위를 바꿨다. 피부는 옅은 몸 윤곽으로만 쓰며 세부가 남지 않게 매끈하게 만들었다. 원본에 치아가 없어 모형에도 없다.
- 모형 파일은 777 KB이고 결과 화면을 열 때만 three.js와 함께 내려받는다. 3D를 쓸 수 없는 기기에서는 안내 문구가 나오고 측정값은 그대로 보인다.
- 모형 파일을 다시 만들려면 원본 압축을 풀고 `node scripts/build-xray-model.mjs <OBJ 폴더>`를 실행한다. 원본의 SHA-256은 스크립트에 적혀 있다.

고른 항목의 측정 관절이 노랗게 빛나고, 각도 항목은 측정한 각도를 부풀리지 않고 선으로 그린다. 끌기, 막대, 360° 버튼으로 돌릴 수 있다. 운영체제에서 움직임 줄이기를 켜면 360° 버튼은 90°씩 넘긴다.

![돌린 모습](assets/posture-xray/posture-xray-02-rotated.png)

## 확인한 것

단위 테스트 8개와, 실제 분석 파이프라인을 거친 브라우저 테스트(모형 표시, 카드와 표의 값 일치, 항목 선택, 회전, 폭 390px에서 가로 넘침 없음). 입력은 공식 테스트 이미지다.
