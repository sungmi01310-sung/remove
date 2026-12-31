"""RAG 사유 코드. 메시지에 문서 본문·질문·모델 출력 내용을 넣지 않는다."""

from __future__ import annotations


class RagError(Exception):
    """재시도해도 결과가 같은 오류(기본). 일시 오류는 RagUnavailable."""

    retryable = False
    status_code = 422

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


class DocumentRejected(RagError):
    """문서 자체 문제(형식·암호화·손상·스캔 문서·한도 초과). code를 사용자에게 그대로 안내한다."""


class RagModelUnavailable(RagError):
    """모델 미설치·체크섬 불일치·허용 목록 밖 모델. 다른 모델이나 외부 API로 대체하지 않는다."""


class RagInputInvalid(RagError):
    pass


class RagUnavailable(RagError):
    retryable = True
    status_code = 503
