# 145. STEP 17 대화 기억과 Checkpoint

## 1. 무엇을 어디에 저장하는가

![Checkpoint 구조](assets/step17/diagrams/06-checkpoint-structure.png)

| 저장소 | 내용 | 관리 |
|---|---|---|
| schema `public` | 실행, 계획, 근거, 초안, 검토 결정 | Prisma Migration |
| schema `agent_checkpoint` | LangGraph 진행 상태 | `PostgresSaver.setup()` |

Checkpoint 테이블은 [setup_agent_checkpoint.py](../apps/ai-server/scripts/setup_agent_checkpoint.py)가 관리자 접속으로 한 번 만든다. AI 서버가 쓰는 DB 계정은 그 schema의 행만 읽고 쓸 수 있고 환자 기록 schema는 볼 수 없다. 서버 시작 때 테이블을 만들지 않으며, 버전이 맞지 않으면 준비되지 않은 상태로 둔다.

임상 기록의 기준은 항상 `public`이다. Checkpoint를 지워도 확정한 결과와 검토 기록은 남는다.

## 2. 대화 기억

같은 대화에서 이어지는 요청("그중 보행만")을 풀기 위해 의도, 기간, 기록 종류만 기억한다. 측정값, 문장, 환자 정보는 기억하지 않는다. 다음 요청은 항상 기록을 다시 조회한다.

대화는 환자 한 명에 고정된다. 환자를 바꾸려면 새 대화를 시작해야 하고, DB 트리거가 변경을 막는다. 대화를 넘어가는 장기 기억은 없다.

## 3. 중단된 뒤 이어서 실행

- `durability="sync"`로 실행한다. 한 단계의 상태가 DB에 저장된 뒤 다음 단계로 간다.
- AI 서버나 Worker가 죽으면 BullMQ가 다시 부르고, 끝난 Node는 건너뛴다.
- 죽는 순간 돌던 Node는 처음부터 다시 돈다. 그래서 저장 작업은 모두 두 번 해도 결과가 같게 만들었다.

| 저장 작업 | 두 번 해도 같은 이유 |
|---|---|
| 도구 호출 | 호출 ID가 같으면 저장된 결과를 돌려준다 |
| 근거 등록 | 내용이 같으면 같은 번호를 준다 |
| 중간 산출물 | 이름이 같으면 덮어쓴다 |
| 초안 | 아직 검토하지 않은 초안이 있으면 그것을 돌려준다 |
| 검토 결정 | 초안 하나에 한 번뿐이다(DB 고유 제약) |

"정확히 한 번 실행"을 보장하지는 않는다. 여러 번 실행될 수 있지만 저장된 결과가 하나로 유지된다.

## 4. 동시 실행 방지

| 상황 | 막는 방법 |
|---|---|
| 한 대화에 요청 두 개 | DB 부분 고유 인덱스: 열린 실행은 대화당 하나 |
| 같은 작업을 두 Worker가 받음 | 작업 점유와 시도 ID |
| 멈췄던 이전 시도가 살아남 | 새 시도가 권한 Token을 바꾸므로 이전 Token은 거부된다 |
| 같은 대화를 두 서버가 실행 | PostgreSQL advisory lock |

## 5. 버전 차이

Graph 버전이나 State 버전이 다르면 이어서 실행하지 않고 `AGENT_CHECKPOINT_INCOMPATIBLE`로 끝낸다. 치료사는 같은 요청을 다시 보내면 된다.

## 6. 보관과 삭제

- 대화는 마지막 활동 뒤 7일(`AGENT_THREAD_RETENTION_DAYS`) 동안 보관한다.
- 기간이 지났거나 삭제한 대화는 정리 작업이 Checkpoint, 요청 문장, 근거 내용, 초안 본문, 검토 의견을 지운다.
- 상태, 건수, 해시, 검토 결정, 감사 기록은 남긴다.
- Checkpoint를 지우지 못하면 삭제 완료로 표시하지 않고 다음 주기에 다시 한다.
- 중간 산출물은 실행이 끝나면 바로 지운다.

![복구 테스트](assets/step17/evaluation/16-recovery-tests.png)
