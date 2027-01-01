"""STEP 20에서 만든 데이터셋."""

from __future__ import annotations


def entries(motion, soap, project, sums) -> list[dict]:  # type: ignore[no-untyped-def]
    return [
        motion(
            "syn-v0.2.0",
            "미지원 동작은 Validation용 4종과 Test용 6종이 서로 겹치지 않는다.",
            "2027-01-01",
        ),
        soap("v4-independent", "dataset_v4_independent.json", "STEP 20에서 고른 방법의 마지막 확인", "2027-01-01"),
    ]
