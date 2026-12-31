# 143. STEP 17 조회 도구와 권한

AI 서버가 쓸 수 있는 조회는 등록된 22개뿐이고 모두 읽기 전용이다. 실제 실행은 NestJS의 Clinical Tool Gateway가 한다.

## 1. 도구 목록

| 담당 | 도구 | 내용 |
|---|---|---|
| 환자 기록 | `get_patient_context` ※ | 등록 상태, 첫·최근 기록일 |
| | `get_patient_record_summary` | 기록 종류별 건수 |
| | `get_exercise_plan_history` | 운동 계획 목록 |
| | `get_exercise_session_history` | 운동 수행 기록 |
| | `get_available_analysis_results` | 분석 종류·검토 상태별 건수 |
| | `get_record_coverage` | 없거나 검토되지 않은 기록 |
| 측정 분석 | `get_posture_results`, `compare_posture_results` | 자세 측정값, 최근 두 건 비교 |
| | `get_gait_results`, `compare_gait_results` | 보행 측정값, 최근 두 건 비교 |
| | `get_motion_results`, `get_exercise_rep_summary`, `get_joint_angle_metrics` | 운동 분석, 반복 횟수, 관절 각도 |
| | `get_measurement_quality` | 측정 품질 |
| | `get_analysis_provenance` ※ | 분석 엔진 버전 |
| 상담 | `get_reviewed_transcript` | 확정한 상담 전사 |
| | `get_confirmed_soap_notes` | 승인한 치료 일지 |
| | `get_consultation_history` | 상담 일시와 상태 |
| | `get_unresolved_review_items` | 검토가 남은 건수 |
| | `get_consultation_record_evidence` ※ | 이미 읽은 상담 근거 다시 확인 |
| 지식 검색 | `search_knowledge` | STEP 16 문서 검색 |
| | `get_knowledge_citation` ※ | 이미 찾은 문서 근거 다시 확인 |

※ 표시는 LLM이 계획에 넣을 수 없고 서버 규칙으로만 부르는 도구다.

필요한 동의: 모든 환자 기록 도구는 `AI_COPILOT_RECORD_SYNTHESIS`. 측정 분석은 `AI_PROCESSING`과 `LANDMARK_DATA_STORAGE`, 전사와 일지는 `CONSULTATION_TRANSCRIPT_STORAGE`가 더 필요하다.

## 2. 인자

받을 수 있는 인자는 `period`(정해진 6가지), `limit`, `query`, `citationId`뿐이다. **환자, 기관, 역할, URL, SQL을 받는 자리가 없다.** 정의되지 않은 인자가 하나라도 있으면 거부한다.

기간과 검색어는 모델 출력을 쓰지 않고 서버가 요청 문장에서 읽은 값으로 정한다. 단, 규칙이 기간을 읽지 못했을 때만 모델이 고른 6가지 중 하나를 쓴다.

도구 이름, 인자, 동의 목록은 [agent-tools.json](../packages/shared-types/contracts/agent-tools.json)에 있고, 백엔드와 AI 서버가 각각 계약 테스트로 같은지 확인한다.

## 3. 호출마다 확인하는 것

1. AI 서버 Token(`AGENT_GATEWAY_TOKEN`)이 맞는가. **이것만으로는 아무 기록도 볼 수 없다.**
2. 이 시도에만 발급한 권한 Token이 맞고 만료되지 않았는가.
3. 작업이 지금 실행 중이고 시도 ID가 최신인가.
4. 요청한 치료사의 로그인이 살아 있는가. 로그아웃하면 멈춘다.
5. 환자가 지금도 담당 환자인가.
6. 동의가 실행을 시작할 때와 같은가. 바뀌었으면 멈춘다.
7. 저장된 계획에 있는 도구인가. 실행당 호출 수가 한도 안인가.

환자와 기관은 실행 기록에 저장된 값만 쓴다. AI 서버에는 환자 ID 대신 되돌릴 수 없는 범위 표시(`scopeRef`)만 준다.

## 4. 중복 호출

도구 호출 ID는 실행, 계획 버전, 도구 이름, 인자로 만든다. 같은 호출이 다시 오면 DB를 다시 조회하지 않고 저장된 근거를 돌려준다. 같은 ID에 다른 인자가 오면 거부한다. 다시 돌려줄 때도 근거의 현재 상태를 확인해, 바뀐 근거는 뺀다.

## 5. 비교 계산

자세와 보행 비교는 Gateway가 저장된 두 결과로 계산한다.

- 같은 촬영 방향, 같은 보행 환경에서 잰 기록끼리만 비교한다. 조건이 다르면 비교하지 않고 이유를 남긴다.
- 변화율은 뜻이 있는 단위에만 계산한다. 각도에는 변화율을 붙이지 않는다.
- 근거에 두 값, 두 날짜, 차이가 함께 남아 AI 서버가 다시 검산한다.
- "좋아졌다", "나빠졌다"는 쓰지 않고 차이만 보여 준다.

## 6. 오류와 재시도

일시 오류(시간 초과, 연결 실패, 5xx, 429)는 도구당 최대 2번 시도한다. 기본 제한 시간은 15초다. 권한과 인자 오류는 다시 시도하지 않는다.
