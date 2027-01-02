# STEP 18 기록 통계 — 화면, API, 접근 제어

## 화면

| 경로 | 사용자 | 내용 |
|---|---|---|
| `/therapist/analytics` | 치료사 | 담당 환자 전체의 기록 현황 |
| `/therapist/patients/[id]/analytics` | 담당 치료사 | 개요, 자세, 관절 움직임, 운동, 보행, 상담, AI Copilot, 데이터 품질 |
| `/patient/analytics` | 환자 | 공개된 결과와 본인 운동 기록 |
| `/admin/analytics` | 관리자 | AI 작업 건수, 실패율, 처리 시간, 사용한 엔진과 모델 |

![자세 탭](assets/step18/screenshots/step18-03-posture.png)

- 기간을 바꾸면 서버가 다시 집계한다. 계산하는 동안에는 앞 결과를 흐리게 두고 그 사실을 글로 알린다.
- 불러오는 중, 새로 계산하는 중, 빈 기간, 오류, 접근 불가, 비교 불가를 구분한다.
- 모든 그래프에 "표로 보기"가 있다. 측정값이 없으면 선을 끊는다. 점 모양으로 품질과 검토 상태를 구분한다.
- 늘고 준 것을 색이나 말로 좋고 나쁨을 표시하지 않는다. 종합 점수는 없다.
- 타임라인에서 상담, 일지, 프로그램, Copilot 결과로 바로 이동한다. 측정 결과는 해당 분석 화면으로 이동한다.

## API

모두 `/api/v1` 아래의 `GET`이다. 기간은 `period`와 `from`·`to`로 받는다. 정의하지 않은 인자는 400이다.

| 경로 | 역할 |
|---|---|
| `/analytics/therapist/overview` | 치료사 |
| `/patients/:id/analytics/{overview,posture,motion,gait,exercise,consultations,agent-results,data-quality,timeline}` | 담당 치료사 |
| `/patients/:id/analytics/metrics/:metricId`, `/patients/:id/analytics/compare?metricId=` | 담당 치료사 |
| `/patients/me/analytics/{overview,metrics,exercise}` | 환자 본인 |
| `/admin/analytics/{operations,ai-jobs,model-status}` | 관리자 |

타임라인은 시각과 ID로 만든 커서로 이어 읽는다. 같은 시각의 기록이 여러 개여도 빠지거나 겹치지 않는다. 한 번에 최대 50건이다. 측정값 점은 묶음마다 최근 200회까지 보내고 요약은 기간 전체로 계산한다.

## 접근 제어

| 요청 | 결과 |
|---|---|
| 담당이 아닌 환자, 다른 기관 환자 | 404(있는지 알려 주지 않는다) |
| 담당 관계가 끝난 환자 | 바로 404, 개요의 숫자에서도 빠진다 |
| 환자가 다른 경로로 요청 | 403 |
| 관리자가 환자 통계를 요청 | 403 |
| 공개하지 않은 결과, 공개 뒤 검토에서 제외한 결과 | 환자에게 보이지 않는다 |

- 기관과 담당 조건은 권한 검사와 별도로 **모든 SQL에 다시 들어간다**. 전체를 읽은 뒤 화면에서 가리지 않는다.
- 상담 본문, 일지 내용, Copilot 요청문은 통계 응답에 없다. 다른 치료사의 Copilot 요청은 세지 않는다.
- 관리자 응답에는 환자·치료사 식별자와 측정값이 없다.
- 브라우저 저장소에 기록을 남기지 않는다. 캐시 키에 기관과 사용자가 들어가고 로그아웃과 기관 전환 때 모두 지운다.

## 동의를 철회한 환자

`AI_PROCESSING`이나 `LANDMARK_DATA_STORAGE` 동의가 없으면 자세·동작·보행 측정값을 돌려주지 않는다(결과 화면과 같은 기준).

- 치료사: 기록 수, 검토 상태, 타임라인은 남는다. 그래프 값, 요약, 기간 비교, 보행 주기 곡선, 실험용 분류의 운동 종류는 비고 `valuesHidden: true`다.
- 환자: 공개된 결과도 0건으로 센다.
- 리포트는 빈 문서를 만들지 않고 기존대로 403으로 거부한다.
- 다시 동의하면 저장된 값이 다시 보인다.
