# 30. 운동 라이브러리 · 일정 · 이행률 (STEP 06)

## 1. 운동 라이브러리 구조

- `Exercise`(헤드): 코드·검색용 제목·카테고리·신체 부위·준비물·상태(DRAFT/PUBLISHED/ARCHIVED)·최신 발행 버전.
- `ExerciseTemplate`(버전 행, API에서는 ExerciseVersion): 이름·설명·수행 방법·주의사항·미디어 식별자·분석 방식·버전 상태.
- 수정은 항상 DRAFT 버전에서 한다. 발행본만 있으면 최신 발행본을 복사한 `version+1` DRAFT를 만든다(운동당 DRAFT 1개).
- 발행(PUBLISHED) 버전은 내용 변경·삭제 불가(DB 트리거). 계획 항목은 버전 ID를 참조하므로 설명을 고쳐도 과거 계획은 그대로다.
- 보관(ARCHIVED): 신규 배정만 차단, 기존 계획·기록·템플릿 표시 유지. 삭제 API는 없다.
- 카테고리(가동성·스트레칭·근력·균형·보행·자세)·신체 부위는 콘텐츠 분류용이며 질환-운동 자동 매칭·추천에 쓰지 않는다. STEP 03의 `UPPER_BODY`·`LOWER_BODY`·`OTHER`는 기존 데이터 호환을 위해 유지한다.
- 미디어: 저작권이 확인된 내부 미디어 식별자만 저장할 수 있고, 외부 URL은 CHECK로 거부한다. 미디어가 없으면 "안내 미디어 없음"으로 표시한다. 서버는 외부 URL을 요청하지 않는다.
- 권한: 조회·등록·수정·발행·보관 모두 THERAPIST(기관 범위). ADMIN에게 임상 운동 지침 발행 권한을 자동 부여하지 않는다. 공유 카탈로그는 이번 범위 밖.

## 2. 일정 생성 · 갱신 정책

- 일정은 **계획당 날짜당 1건**(`ExerciseSchedule`)이다. 그날 요일에 해당하는 항목들을 수행한다(`scheduleDays`, ISO 1=월…7=일).
- 날짜 계산은 순수 함수 `scheduleDates(start, end, items, fromDate)`로, 활성화 시 `fromDate = 기관 시간대의 오늘`이다(과거 일정은 만들지 않음).
- `ScheduleSyncService.sync()`가 상태·구성 변경 시 **오늘 이후의 미수행 일정만** 맞춘다.

| 기존 일정 상태 | 동작 |
|---|---|
| 세션 있음, IN_PROGRESS·COMPLETED·PARTIALLY_COMPLETED·SKIPPED | 보존(변경 없음) |
| SCHEDULED/CANCELLED(세션 없음) & 필요한 날짜 | SCHEDULED + 새 버전 ID |
| SCHEDULED(세션 없음) & 불필요한 날짜 | CANCELLED + 사유(PLAN_CHANGED/PAUSED/COMPLETED/CANCELLED) |
| 없음 & 필요한 날짜 | `createMany(skipDuplicates)` |
| 오늘 이전 | 항상 보존 |

- 일시 중지는 미래 미수행 일정을 취소하고, 재개는 취소된 날짜를 최신 버전으로 되살린다(`(계획, 날짜)` 유니크라 중복 없음).
- 최대 기간 366일(CHECK) → 한 계획의 일정 생성량 상한이 있다.

## 3. 시간대 처리

- 기관 기본 시간대 `Organization.timezone = 'Asia/Seoul'`(IANA).
- 달력 날짜(`scheduledDate`, `assessedAt`, `targetDate`, 계획 기간)는 PostgreSQL `date`, API는 `'YYYY-MM-DD'`.
- 시점(`startedAt`, `endedAt`, `recordedAt`, `publishedAt` …)은 UTC `timestamptz(3)`, 화면은 Asia/Seoul로 표시.
- "오늘" = `dateInTimeZone(ClockService.now(), organization.timezone)`. 서버·브라우저 시간대와 무관하다.
  - 예: UTC 2027-01-12 15:00 = KST 2027-01-13 00:00 → 오늘은 2027-01-13(단위 테스트).
- 테스트·E2E는 `APP_FIXED_NOW`로 서버 시각을 고정한다(production에서는 설정 시 시작 거부).

## 4. 운동 이행률(adherence) 계산 공식

> 운동 이행률은 기록된 일정 수행 비율이며 **의학적 회복률·치료 효과가 아니다.**
> 치료 효과·질환 개선률·완치 가능성·부상 위험·재활 적합성 점수는 계산하지 않는다.

```
대상(eligible) = 기간 내 일정 중
                 (오늘 이전이고 취소되지 않은 일정) + (오늘 일정 중 완료·부분완료·건너뜀으로 결론난 일정)
완료율(completionRate) = 완료 / 대상 × 100  (소수 1자리)
부분완료율(partialRate) = 부분완료 / 대상 × 100
대상 = 0 → completionRate = null, dataStatus = 'INSUFFICIENT_DATA' (0%로 표시하지 않음)
```

| 분류 | 규칙 |
|---|---|
| 완료 | `COMPLETED` |
| 부분 완료 | `PARTIALLY_COMPLETED` — 완료에 포함하지 않음 |
| 건너뜀 | `SKIPPED` — 분모에 포함 |
| 미수행(missed) | 오늘 이전 `SCHEDULED`/`IN_PROGRESS` — 저장하지 않고 조회 시 계산 |
| 오늘 대기(pendingToday) | 오늘 `SCHEDULED`/`IN_PROGRESS` — 분모 제외 |
| 미래(upcoming) | 내일 이후 — 분모 제외 |
| 취소 | `CANCELLED` — 분모 제외 |

- 집계는 `exerciseSchedule.groupBy(scheduledDate, status)`로 DB에서 하고, 결과만 반환한다(Frontend가 전체 레코드로 계산하지 않음).
- 일정은 (계획, 날짜) 유니크라 같은 날 여러 번 완료해도 집계가 부풀지 않는다.
- 기본 기간: 최근 30일(환자 화면은 7일/30일/직접 선택, 최대 366일).
- 예시 검증(단위 테스트): 예정 10, 완료 7, 부분 1, 건너뜀 2 → completionRate 70, partialRate 10.

## 5. 세션 결과 → 일정 상태

| 조건 | 일정 |
|---|---|
| 그날 수행 대상 항목이 모두 COMPLETED | COMPLETED |
| 하나 이상 COMPLETED/PARTIAL | PARTIALLY_COMPLETED |
| 기록 없음·모두 SKIPPED | 완료 거부(중단·건너뛰기 사용) |
