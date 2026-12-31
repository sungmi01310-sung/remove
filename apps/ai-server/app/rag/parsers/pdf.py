"""PDF Parser(pypdf). 텍스트만 읽는다 — JavaScript·첨부 파일·외부 링크는 열거나 실행하지 않는다.

한계(문서 128): 표는 셀 구조가 아니라 텍스트 줄로, 다단 편집은 PDF에 기록된 순서로 추출된다.
이미지로만 된 페이지는 읽지 못하며(OCR 미지원) 성공으로 처리하지 않는다.
"""

from __future__ import annotations

import io
import logging

from app.rag.errors import DocumentRejected
from app.rag.parsers.base import (
    DocumentParser,
    ParsedDocument,
    ParsedPage,
    ParserLimits,
    build_sections,
    check_text,
)
from app.rag.parsers.text import numbered_headings

PAGE_SEPARATOR = "\n\n"
# 페이지당 평균 글자 수가 이보다 적고 이미지가 있으면 스캔 문서로 본다
MIN_AVG_CHARS_PER_PAGE = 16


class PdfParser(DocumentParser):
    source_format = "PDF"
    name = "pypdf"

    @property
    def version(self) -> str:  # type: ignore[override]
        import pypdf

        return f"{pypdf.__version__}+remove.1"

    def parse(self, data: bytes, limits: ParserLimits) -> ParsedDocument:
        from pypdf import PdfReader
        from pypdf.errors import PyPdfError

        logging.getLogger("pypdf").setLevel(logging.CRITICAL)  # 손상 파일 경고에 문서 조각이 섞이지 않게 한다
        if not data.startswith(b"%PDF-"):
            raise DocumentRejected("PDF_SIGNATURE_INVALID")
        try:
            reader = PdfReader(io.BytesIO(data), strict=False)
            if reader.is_encrypted:
                raise DocumentRejected("PDF_ENCRYPTED")
            count = len(reader.pages)
        except DocumentRejected:
            raise
        except (
            PyPdfError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            IndexError,
            RecursionError,
            OSError,
        ) as exc:
            raise DocumentRejected("PDF_CORRUPTED") from exc
        if count == 0:
            raise DocumentRejected("DOCUMENT_EMPTY")
        if count > limits.max_pages:
            raise DocumentRejected("DOCUMENT_TOO_MANY_PAGES")

        parts: list[str] = []
        pages: list[ParsedPage] = []
        blank: list[int] = []
        image_only = 0
        pos = 0
        for i in range(count):
            try:
                page = reader.pages[i]
                content = (page.extract_text() or "").replace("\x00", "")
                if not content.strip():
                    blank.append(i + 1)
                    image_only += int(self._has_image(page))
            except (PyPdfError, ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError) as exc:
                # 일부 페이지만 읽힌 문서를 성공으로 만들지 않는다
                raise DocumentRejected("PDF_CORRUPTED") from exc
            pages.append(ParsedPage(i + 1, pos, pos + len(content)))
            parts.append(content)
            pos += len(content)
            if pos > limits.max_characters:
                raise DocumentRejected("DOCUMENT_TOO_LONG")
            pos += len(PAGE_SEPARATOR)
        text = PAGE_SEPARATOR.join(parts)
        chars = len("".join(text.split()))
        if image_only and (chars == 0 or chars / count < MIN_AVG_CHARS_PER_PAGE):
            raise DocumentRejected("SCANNED_DOCUMENT_UNSUPPORTED")
        check_text(text, limits)
        doc = ParsedDocument(
            self.source_format, self.name, self.version, text, pages, build_sections(numbered_headings(text), len(text))
        )
        if image_only:
            doc.warnings.append("IMAGE_ONLY_PAGES_SKIPPED")
        if len(blank) > image_only:
            doc.warnings.append("BLANK_PAGES")
        return doc

    @staticmethod
    def _has_image(page: object) -> bool:
        res = page.get("/Resources")  # type: ignore[attr-defined]
        xobj = res.get_object().get("/XObject") if res is not None else None
        if xobj is None:
            return False
        return any(o.get_object().get("/Subtype") == "/Image" for o in xobj.get_object().values())
