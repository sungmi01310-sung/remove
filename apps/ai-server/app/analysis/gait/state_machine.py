"""좌우 발 독립 보행 이벤트 상태 머신(문서 88 §State Machine).

상태: UNKNOWN → CONTACT_CANDIDATE → CONTACT_ESTIMATED → OFF_CANDIDATE → SWING_ESTIMATED → (CONTACT_CANDIDATE …)
      관측 구간이 끊기면 INTERRUPTED 후 새 구간에서 UNKNOWN부터 다시 시작한다.

예상 순서: INITIAL_CONTACT_PROXY → FOOT_OFF_PROXY → INITIAL_CONTACT_PROXY

규칙
- 같은 종류 후보가 minEventIntervalMs 안에 연속 → 중복. Prominence가 큰 후보를 남기고 나머지는 DUPLICATE_PEAK로 거부
  (선택 근거 기록). 동률이면 먼저 나온 후보.
- CONTACT 다음 다시 CONTACT(간격 충분) → 둘 다 남기되 MISSING_FOOT_OFF 플래그. 누락된 FOOT_OFF를 만들지 않는다.
- SWING 다음 다시 FOOT_OFF → MISSING_INITIAL_CONTACT 플래그. 누락된 CONTACT를 만들지 않는다.
- 구간 첫 이벤트가 FOOT_OFF여도 허용(녹화 시작 전 접촉은 추정하지 않음 — Step으로 세지 않음).
- 반대쪽 발 이벤트를 자동 생성하지 않는다(좌우 교대 확인은 temporal_metrics에서 플래그로만).
"""

from __future__ import annotations

from dataclasses import dataclass

from app.analysis.gait.event_detection import Candidate

UNKNOWN = "UNKNOWN"
CONTACT_CANDIDATE = "CONTACT_CANDIDATE"
CONTACT_ESTIMATED = "CONTACT_ESTIMATED"
OFF_CANDIDATE = "OFF_CANDIDATE"
SWING_ESTIMATED = "SWING_ESTIMATED"
INTERRUPTED = "INTERRUPTED"
STATES = (UNKNOWN, CONTACT_CANDIDATE, CONTACT_ESTIMATED, OFF_CANDIDATE, SWING_ESTIMATED, INTERRUPTED)


@dataclass(frozen=True)
class StateTransition:
    t_ms: float
    side: str
    segment_id: int
    from_state: str
    to_state: str
    reason: str


@dataclass
class SideMachineResult:
    transitions: list[StateTransition]
    sequence_mismatch_count: int
    duplicate_count: int


def _better(a: Candidate, b: Candidate) -> bool:
    """a가 b보다 적합한가(Prominence 큰 쪽, 동률이면 먼저 나온 쪽)."""
    pa, pb = a.prominence or 0.0, b.prominence or 0.0
    if pa != pb:
        return pa > pb
    return a.t_ms < b.t_ms


def run_side_machine(candidates: list[Candidate], min_interval_ms: float) -> SideMachineResult:
    """한 발의 후보(여러 구간, 종류 혼합)를 시간순으로 처리. Candidate.accepted/rejection_reason/flags를 갱신한다."""
    trs: list[StateTransition] = []
    mismatch = dup = 0
    cands = sorted([c for c in candidates if c.accepted], key=lambda c: (c.segment_id, c.t_ms))
    state = UNKNOWN
    seg: int | None = None
    last: dict[str, Candidate | None] = {"INITIAL_CONTACT_PROXY": None, "FOOT_OFF_PROXY": None}
    prev_event: Candidate | None = None

    def go(c: Candidate, to: str, why: str) -> None:
        nonlocal state
        trs.append(StateTransition(c.t_ms, c.side, c.segment_id, state, to, why))
        state = to

    for c in cands:
        if seg is not None and c.segment_id != seg:
            trs.append(StateTransition(c.t_ms, c.side, c.segment_id, state, INTERRUPTED, "SEGMENT_BREAK"))
            state = INTERRUPTED
            trs.append(StateTransition(c.t_ms, c.side, c.segment_id, INTERRUPTED, UNKNOWN, "NEW_SEGMENT"))
            state = UNKNOWN
            last = {"INITIAL_CONTACT_PROXY": None, "FOOT_OFF_PROXY": None}
            prev_event = None
        seg = c.segment_id
        is_ic = c.event_type == "INITIAL_CONTACT_PROXY"
        cand_state, est_state = (CONTACT_CANDIDATE, CONTACT_ESTIMATED) if is_ic else (OFF_CANDIDATE, SWING_ESTIMATED)
        before = state
        go(c, cand_state, "IC_CANDIDATE" if is_ic else "FO_CANDIDATE")
        same = last[c.event_type]
        # 중복: 같은 종류가 최소 간격 안(사이에 다른 종류 이벤트가 없을 때만)
        if same is not None and prev_event is same and c.t_ms - same.t_ms < min_interval_ms:
            dup += 1
            if _better(c, same):
                same.accepted, same.rejection_reason = False, "DUPLICATE_PEAK"
                same.flags.append("REPLACED_BY_HIGHER_PROMINENCE")
                last[c.event_type] = c
                prev_event = c
                go(c, est_state, "DUPLICATE_REPLACED_PREVIOUS")
            else:
                c.accepted, c.rejection_reason = False, "DUPLICATE_PEAK"
                c.flags.append("LOWER_PROMINENCE_THAN_NEIGHBOR")
                go(c, before, "DUPLICATE_REJECTED")
            continue
        # 순서 확인(누락 이벤트를 만들지 않음 — 플래그만)
        if is_ic and before == CONTACT_ESTIMATED:
            c.flags.append("MISSING_FOOT_OFF_BEFORE")
            mismatch += 1
        if not is_ic and before == SWING_ESTIMATED:
            c.flags.append("MISSING_INITIAL_CONTACT_BEFORE")
            mismatch += 1
        last[c.event_type] = c
        prev_event = c
        go(c, est_state, "ACCEPTED")
    return SideMachineResult(trs, mismatch, dup)
