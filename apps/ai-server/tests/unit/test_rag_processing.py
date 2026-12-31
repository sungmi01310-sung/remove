"""STEP 16 문서 처리: Parser·정규화·청킹(모델 불필요). Tokenizer는 공백·글자 기반 대역을 쓴다."""

from __future__ import annotations

import hashlib
import io
import json
import re
import unicodedata
from pathlib import Path

import pytest

from app.rag.chunking.chunker import ChunkConfig, chunk_document, split_units
from app.rag.errors import DocumentRejected, RagInputInvalid
from app.rag.normalization import normalize
from app.rag.parsers import sandbox
from app.rag.parsers.base import ParsedDocument, ParserLimits, pages_for_span
from app.rag.parsers.sandbox import parse_document, parse_in_subprocess

BASE = Path(__file__).resolve().parents[2] / "evaluation" / "knowledge"
LIMITS = ParserLimits()


class FakeTokens:
    """2글자씩 묶는 결정적 대역(실제 Tokenizer 검증은 test_rag_real_models.py)."""

    def offsets(self, text: str) -> list[tuple[int, int]]:
        return [m.span() for m in re.finditer(r"\S{1,2}", text)]


def md(text: str) -> ParsedDocument:
    return parse_document("MARKDOWN", text.encode(), LIMITS)


def test_markdown_sections_and_code_fence() -> None:
    d = md("서문\n\n# 가\n본문1\n\n## 나\n```\n# 제목 아님\n```\n본문2\n\n# 다\n본문3\n")
    assert [s.path for s in d.sections] == [(), ("가",), ("가", "나"), ("다",)]
    assert "# 제목 아님" in d.text[d.sections[2].start : d.sections[2].end]
    assert "".join(d.text[s.start : s.end] for s in d.sections) == d.text


def test_txt_numbered_headings_exclude_lists_and_sentences() -> None:
    d = parse_document(
        "TXT", "1. 개요\n\n본문이다.\n\n1. 사과\n2. 배\n\n2. 절차를 따른다.\n\n제2장 점검\n내용\n".encode(), LIMITS
    )
    assert [s.title for s in d.sections if s.title] == ["1. 개요", "제2장 점검"]


@pytest.mark.parametrize(
    ("fmt", "data", "code"),
    [
        ("TXT", "한글".encode("cp949"), "TEXT_ENCODING_INVALID"),
        ("TXT", b"abc\x00def", "TEXT_ENCODING_INVALID"),
        ("MARKDOWN", b"  \n\n ", "DOCUMENT_EMPTY"),
        ("PDF", b"MZ\x90 not a pdf", "PDF_SIGNATURE_INVALID"),
        ("PDF", b"%PDF-1.7\ngarbage", "PDF_CORRUPTED"),
    ],
)
def test_rejected_documents(fmt: str, data: bytes, code: str) -> None:
    with pytest.raises(DocumentRejected) as e:
        parse_document(fmt, data, LIMITS)
    assert e.value.code == code


def _pdf(pages: int = 1, password: str | None = None, image: bool = False) -> bytes:
    from pypdf import PdfWriter
    from pypdf.generic import DictionaryObject, NameObject, NumberObject, StreamObject

    w = PdfWriter()
    for _ in range(pages):
        page = w.add_blank_page(200, 200)
        if image:
            x = StreamObject()
            x.set_data(b"\x00")
            x.update(
                {
                    NameObject("/Type"): NameObject("/XObject"),
                    NameObject("/Subtype"): NameObject("/Image"),
                    NameObject("/Width"): NumberObject(1),
                    NameObject("/Height"): NumberObject(1),
                }
            )
            page[NameObject("/Resources")] = DictionaryObject(
                {NameObject("/XObject"): DictionaryObject({NameObject("/Im0"): w._add_object(x)})}
            )
    if password:
        w.encrypt(password, algorithm="RC4-128")
    buf = io.BytesIO()
    w.write(buf)
    return buf.getvalue()


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (lambda: _pdf(password="x"), "PDF_ENCRYPTED"),  # noqa: S106
        (lambda: _pdf(image=True), "SCANNED_DOCUMENT_UNSUPPORTED"),
        (lambda: _pdf(), "DOCUMENT_EMPTY"),
        (lambda: _pdf(pages=3), "DOCUMENT_TOO_MANY_PAGES"),
    ],
)
def test_pdf_rejections(data, code: str) -> None:
    with pytest.raises(DocumentRejected) as e:
        parse_document("PDF", data(), ParserLimits(max_pages=2))
    assert e.value.code == code


def test_real_korean_pdf_pages_and_headers() -> None:
    d = parse_document("PDF", (BASE / "corpus" / "privacy-3.0.pdf").read_bytes(), LIMITS)
    assert len(d.pages) == 3
    at = d.text.index("90일 동안")
    assert pages_for_span(d.pages, at, at + 5) == (2, 2)
    n = normalize(d)
    header = "가온재활센터 내부 문서 | 환자 데이터 개인정보 보호 절차 3.0"
    assert d.text.count(header) == 3 and n.text.count(header) == 1


def test_corpus_checksums_match() -> None:
    sums = json.loads((BASE / "corpus_checksums.json").read_text(encoding="utf-8"))
    assert len(sums) >= 20
    for s in sums.values():
        assert hashlib.sha256((BASE / "corpus" / s["file"]).read_bytes()).hexdigest() == s["sha256"]


def test_subprocess_parser_matches_and_enforces_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    data = "# 제목\n본문이다.\n".encode()
    assert parse_in_subprocess("MARKDOWN", data, LIMITS, 30, 512 << 20) == parse_document("MARKDOWN", data, LIMITS)
    with pytest.raises(DocumentRejected) as e:
        parse_in_subprocess("MARKDOWN", b" ", LIMITS, 30, 512 << 20)
    assert e.value.code == "DOCUMENT_EMPTY"
    with pytest.raises(DocumentRejected) as e:
        parse_in_subprocess("MARKDOWN", data, LIMITS, 30, 1 << 20)
    assert e.value.code == "PARSER_MEMORY_LIMIT"
    with pytest.raises(DocumentRejected) as e:
        parse_in_subprocess("MARKDOWN", data, LIMITS, 0.0, 512 << 20)
    assert e.value.code == "PARSER_TIMEOUT"
    with pytest.raises(DocumentRejected) as e:
        parse_in_subprocess("DOCX", data, LIMITS, 30, 512 << 20)
    assert e.value.code == "DOCUMENT_FORMAT_UNSUPPORTED"


def test_subprocess_does_not_inherit_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict = {}
    real = sandbox.subprocess.Popen

    def spy(*a, **k):
        seen.update(k["env"])
        return real(*a, **k)

    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", "x" * 40)
    monkeypatch.setattr(sandbox.subprocess, "Popen", spy)
    parse_in_subprocess("TXT", "본문이다.".encode(), LIMITS, 30, 512 << 20)
    assert seen and "AI_INTERNAL_SERVICE_TOKEN" not in seen


def test_normalization_keeps_meaning_and_offsets() -> None:
    src = "왼쪽  무릎은\t30°\u200b 이하가 아니다.\r\n\r\n\r\n\r\nv2.0 ㎝ ①\x07끝"
    decomposed = unicodedata.normalize("NFD", src)
    for text in (src, decomposed):
        d = ParsedDocument("TXT", "t", "1", text, [], [])
        n = normalize(d)
        assert n.text == "왼쪽 무릎은 30° 이하가 아니다.\n\nv2.0 ㎝ ① 끝"
        at = n.text.index("30°")
        s, e = n.to_source(at, at + 3)
        assert text[s:e].startswith("30°")
        s, e = n.to_source(0, 2)
        assert unicodedata.normalize("NFC", text[s:e]).strip() == "왼쪽"


@pytest.mark.parametrize("strategy", ["FIXED_TOKEN", "PARAGRAPH", "SECTION"])
@pytest.mark.parametrize("name", ["privacy-3.0.pdf", "data-quality-1.0.md", "injection-visitor-1.0.txt"])
def test_chunks_are_exact_source_spans_and_deterministic(strategy, name: str) -> None:
    fmt = {"pdf": "PDF", ".md": "MARKDOWN", "txt": "TXT"}[name[-3:]]
    d = parse_document(fmt, (BASE / "corpus" / name).read_bytes(), LIMITS)
    n = normalize(d)
    cfg = ChunkConfig(strategy, 128, 24)
    chunks = chunk_document(d, n, "제목", cfg, FakeTokens(), 512)
    assert chunks == chunk_document(d, n, "제목", cfg, FakeTokens(), 512)
    covered = set()
    for i, c in enumerate(chunks):
        assert c.index == i and c.token_count <= 128
        assert d.text[c.source_start : c.source_end] == c.content
        assert c.search_text.startswith("제목")
        covered |= set(range(c.source_start, c.source_end))
        if fmt == "PDF":
            assert (c.page_start, c.page_end) == pages_for_span(d.pages, c.source_start, c.source_end)
    # 공백과 반복 머리말을 빼면 빠진 글자가 없다
    dropped = {i for s, e in n.dropped_spans for i in range(s, e)}
    missing = [i for i, ch in enumerate(d.text) if not ch.isspace() and i not in covered and i not in dropped]
    assert missing == []


def test_section_chunks_do_not_cross_sections() -> None:
    d = md("# 가\n\n## 나\n왼쪽 설명이다.\n\n## 다\n오른쪽 설명이다.\n")
    chunks = chunk_document(d, normalize(d), "문서", ChunkConfig("SECTION", 64, 8), FakeTokens(), 512)
    assert [c.section_path for c in chunks] == [("가", "나"), ("가", "다")]
    assert "# 가" in chunks[0].content  # 본문 없는 상위 제목도 버리지 않는다
    assert "오른쪽" not in chunks[0].content


def test_chunk_overlap_and_progress() -> None:
    text = "# 가\n" + " ".join(f"문장 번호 {i}번 내용이다." for i in range(60))
    d = md(text)
    n = normalize(d)
    a = chunk_document(d, n, "t", ChunkConfig("SECTION", 64, 0), FakeTokens(), 512)
    b = chunk_document(d, n, "t", ChunkConfig("SECTION", 64, 20), FakeTokens(), 512)
    assert all(x.source_end <= y.source_start for x, y in zip(a, a[1:], strict=False))
    assert any(x.source_end > y.source_start for x, y in zip(b, b[1:], strict=False))
    assert all(x.source_start < y.source_start for x, y in zip(b, b[1:], strict=False))


def test_chunk_config_limits() -> None:
    d = md("# 가\n본문이다.")
    with pytest.raises(RagInputInvalid) as e:
        chunk_document(d, normalize(d), "t", ChunkConfig("SECTION", 768, 0), FakeTokens(), 509)
    assert e.value.code == "CHUNK_CONFIG_EXCEEDS_MODEL"
    with pytest.raises(RagInputInvalid):
        ChunkConfig("SECTION", 64, 40)
    assert ChunkConfig("SECTION", 256, 32).config_hash("m1") != ChunkConfig("SECTION", 256, 32).config_hash("m2")


def test_split_units_keeps_wrapped_lines_and_decimals() -> None:
    t = "거리는 2.5 m 이상으로\n한다. 높이는 1. 과 다르다.\n- 항목 하나\n- 항목 둘"
    units = [t[s:e] for s, e in split_units(t, 0, len(t))]
    assert units[0] == "거리는 2.5 m 이상으로\n한다."
    assert units[-2:] == ["- 항목 하나", "- 항목 둘"]
