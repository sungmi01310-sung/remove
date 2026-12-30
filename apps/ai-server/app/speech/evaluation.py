"""STT 평가 지표(STEP 14, 문서 112). 평가 전에 규칙을 고정하고, 오류를 숨기는 정규화를 하지 않는다.

정규화 단계
- strict: Unicode NFC만
- normalized: NFC + 소문자 + 문장부호 제거 + 공백 하나로(띄어쓰기 자체는 남김)
- whitespace-insensitive: normalized에서 공백 제거(한국어 띄어쓰기 차이를 오류에서 뺀 값 — 별도 지표로만 보고)
- numeral-normalized: normalized + "한글 수사 + 단위"를 아라비아 숫자로(예: 다섯 번 → 5번). 별도 지표로만 보고.
  왼쪽/오른쪽, 있다/없다, 5회/10회, 아프다/아프지 않다를 같게 만들지 않는다(의미가 다르면 그대로 오류).

CER = (S + D + I) / N(정답 글자 수), WER = (S + D + I) / N(정답 어절 수, 공백 분리 — 한국어 어절 기준 한계 있음).
여러 파일 합산은 총 오류 수 / 총 정답 길이(micro). 파일별 평균(macro)은 따로 표시한다. 100% 초과를 자르지 않는다.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Any

_PUNCT = re.compile(r"[\.,!?…·\"'“”‘’()\[\]{}:;~\-]")
_WS = re.compile(r"\s+")

_NATIVE = {
    "한": 1,
    "두": 2,
    "세": 3,
    "네": 4,
    "다섯": 5,
    "여섯": 6,
    "일곱": 7,
    "여덟": 8,
    "아홉": 9,
    "열": 10,
    "열한": 11,
    "열두": 12,
    "스무": 20,
    "스물": 20,
}
_SINO = {"일": 1, "이": 2, "삼": 3, "사": 4, "오": 5, "육": 6, "칠": 7, "팔": 8, "구": 9}
_UNITS = "번|회|점|분|시|개|세트|주|가지|초|시간"
_NATIVE_RE = re.compile(r"(열한|열두|스무|스물|다섯|여섯|일곱|여덟|아홉|한|두|세|네|열)\s?(" + _UNITS + r")")
_SINO_RE = re.compile(r"((?:[일이삼사오육칠팔구]?십)?[일이삼사오육칠팔구]?)\s?(" + _UNITS + r")(?![가-힣])")


def strict(text: str) -> str:
    return unicodedata.normalize("NFC", text).strip()


def normalized(text: str) -> str:
    t = unicodedata.normalize("NFC", text).lower()
    t = _PUNCT.sub(" ", t)
    return _WS.sub(" ", t).strip()


def no_space(text: str) -> str:
    return normalized(text).replace(" ", "")


def _sino_value(s: str) -> int | None:
    if not s:
        return None
    if "십" in s:
        a, _, b = s.partition("십")
        tens = _SINO.get(a, 1) if a else 1
        ones = _SINO.get(b, 0) if b else 0
        return tens * 10 + ones
    return _SINO.get(s)


def numeral_normalized(text: str) -> str:
    t = normalized(text)
    t = _NATIVE_RE.sub(lambda m: f"{_NATIVE[m.group(1)]}{m.group(2)}", t)

    def sino(m: re.Match[str]) -> str:
        v = _sino_value(m.group(1))
        return f"{v}{m.group(2)}" if v is not None else m.group(0)

    t = _SINO_RE.sub(sino, t)
    t = re.sub(r"(\d)\s+(" + _UNITS + r")", r"\1\2", t)
    return t


@dataclass(frozen=True)
class EditCounts:
    substitutions: int
    deletions: int
    insertions: int
    reference_length: int

    @property
    def errors(self) -> int:
        return self.substitutions + self.deletions + self.insertions

    @property
    def rate(self) -> float | None:
        return None if self.reference_length == 0 else self.errors / self.reference_length


def levenshtein_counts(ref: list[str], hyp: list[str]) -> EditCounts:
    """검증 가능한 자체 구현(jiwer 결과와 테스트로 교차 확인). 같은 거리에서는 S를 우선한다."""
    n, m = len(ref), len(hyp)
    d = [[(0, 0, 0)] * (m + 1) for _ in range(n + 1)]  # (S, D, I)
    for i in range(1, n + 1):
        d[i][0] = (0, i, 0)
    for j in range(1, m + 1):
        d[0][j] = (0, 0, j)
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if ref[i - 1] == hyp[j - 1]:
                d[i][j] = d[i - 1][j - 1]
                continue
            s, de, ins = d[i - 1][j - 1], d[i - 1][j], d[i][j - 1]
            cands = [
                (sum(s) + 1, (s[0] + 1, s[1], s[2])),
                (sum(de) + 1, (de[0], de[1] + 1, de[2])),
                (sum(ins) + 1, (ins[0], ins[1], ins[2] + 1)),
            ]
            d[i][j] = min(cands, key=lambda c: c[0])[1]
    s, de, ins = d[n][m]
    return EditCounts(s, de, ins, n)


def char_counts(ref: str, hyp: str) -> EditCounts:
    return levenshtein_counts(list(ref), list(hyp))


def word_counts(ref: str, hyp: str) -> EditCounts:
    return levenshtein_counts(ref.split(), hyp.split())


def aggregate(counts: list[EditCounts]) -> dict[str, Any]:
    s = sum(c.substitutions for c in counts)
    d = sum(c.deletions for c in counts)
    i = sum(c.insertions for c in counts)
    n = sum(c.reference_length for c in counts)
    per = [c.rate for c in counts if c.rate is not None]
    return {
        "substitutions": s,
        "deletions": d,
        "insertions": i,
        "referenceLength": n,
        "microRate": None if n == 0 else round((s + d + i) / n, 4),
        "macroRate": None if not per else round(sum(per) / len(per), 4),
    }


NEG_RE = re.compile(r"않|없|못|아니|안\s")
LAT_TERMS = ("왼쪽", "오른쪽")
NUM_PAIR_RE = re.compile(r"(\d+)(" + _UNITS + r")")


def critical_errors(sample: dict[str, Any], hyp: str) -> dict[str, Any]:
    """정답 태그 기준 중요 표현 오류. 문자열 존재 여부로만 판정한다(의미 추론 없음)."""
    h = normalized(hyp)
    hn = numeral_normalized(hyp)
    out: dict[str, Any] = {
        "lateralityExpected": 0,
        "lateralityErrors": 0,
        "negationExpected": 0,
        "negationErrors": 0,
        "numbersExpected": 0,
        "numberErrors": 0,
        "termsExpected": 0,
        "termsFound": 0,
        "missingTerms": [],
    }
    ref_lat = sample.get("laterality") or []
    for side in LAT_TERMS:
        exp = sum(1 for x in ref_lat if x == side)
        got = h.count(side)
        out["lateralityExpected"] += exp
        out["lateralityErrors"] += abs(exp - got)
    ref_neg = bool(sample.get("negation"))
    hyp_neg = bool(NEG_RE.search(h + " "))
    out["negationExpected"] = int(ref_neg)
    out["negationErrors"] = int(ref_neg != hyp_neg)
    ref_pairs = NUM_PAIR_RE.findall(numeral_normalized(" ".join(sample.get("numbers") or [])))
    hyp_pairs = NUM_PAIR_RE.findall(hn)
    out["numbersExpected"] = len(ref_pairs)
    remaining = list(hyp_pairs)
    for p in ref_pairs:
        if p in remaining:
            remaining.remove(p)
        else:
            out["numberErrors"] += 1
    for term in sample.get("terms") or []:
        out["termsExpected"] += 1
        if normalized(term).replace(" ", "") in h.replace(" ", ""):
            out["termsFound"] += 1
        else:
            out["missingTerms"].append(term)
    return out


def term_insertions(reference: str, hyp: str, vocabulary: list[str]) -> list[str]:
    """정답에 없는데 가설에 나타난 도메인 용어(도메인 Prompt 삽입 위험 평가용)."""
    r = normalized(reference).replace(" ", "")
    h = normalized(hyp).replace(" ", "")
    return [t for t in vocabulary if (k := normalized(t).replace(" ", "")) and k in h and k not in r]
