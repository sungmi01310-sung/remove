"""STEP 16 평가용 지식 문서 생성: corpus_src/*.md → corpus/*.pdf|md|txt + checksums.json.

  python scripts/build_knowledge_corpus.py --font-dir <NanumGothic-Regular.ttf, NanumGothic-Bold.ttf 폴더>

생성 전용 의존성: reportlab(서버·CI에는 설치하지 않는다). 글꼴은 NanumGothic(OFL)이며 PDF에 부분 포함된다.
PDF 표현: '%%PAGE'는 쪽 나누기, '#' 제목은 굵은 줄, 매 쪽 머리말·꼬리말을 넣는다(반복 문구 제거 시험용).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path

BASE = Path(__file__).resolve().parents[1] / "evaluation" / "knowledge"


def build_pdf(src: Path, out: Path, title: str, version: str, font_dir: Path) -> None:
    from reportlab import rl_config
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer

    rl_config.invariant = 1  # 같은 입력이면 같은 바이트
    pdfmetrics.registerFont(TTFont("Nanum", str(font_dir / "NanumGothic-Regular.ttf")))
    pdfmetrics.registerFont(TTFont("NanumB", str(font_dir / "NanumGothic-Bold.ttf")))
    body = ParagraphStyle("body", fontName="Nanum", fontSize=11, leading=18, spaceAfter=8)
    head = ParagraphStyle("head", fontName="NanumB", fontSize=13, leading=20, spaceBefore=10, spaceAfter=6)
    flow: list = []
    for block in src.read_text(encoding="utf-8").split("\n\n"):
        b = block.strip()
        if b == "%%PAGE":
            flow.append(PageBreak())
        elif b.startswith("#"):
            flow.append(Paragraph(b.lstrip("# "), head))
        elif b:
            flow.append(Paragraph(b.replace("&", "&amp;").replace("<", "&lt;"), body))
            flow.append(Spacer(1, 2))

    def frame(canvas, doc) -> None:  # noqa: ANN001
        canvas.setFont("Nanum", 8)
        canvas.drawString(72, A4[1] - 40, f"가온재활센터 내부 문서 | {title} {version}")
        canvas.drawCentredString(A4[0] / 2, 30, f"- {doc.page} -")

    SimpleDocTemplate(str(out), pagesize=A4, topMargin=64, bottomMargin=56, title=title, author="RE:MOVE").build(
        flow, onFirstPage=frame, onLaterPages=frame
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--font-dir", type=Path, required=True)
    a = ap.parse_args()
    manifest = json.loads((BASE / "corpus_manifest.json").read_text(encoding="utf-8"))
    out_dir = BASE / "corpus"
    out_dir.mkdir(exist_ok=True)
    ext = {"PDF": ".pdf", "MARKDOWN": ".md", "TXT": ".txt"}
    sums = {}
    for d in manifest["documents"]:
        src = BASE / "corpus_src" / d["source"]
        out = out_dir / (d["versionId"].replace("@", "-") + ext[d["format"]])
        if d["format"] == "PDF":
            build_pdf(src, out, d["title"], d["version"], a.font_dir)
        else:
            shutil.copyfile(src, out)
        sums[d["versionId"]] = {"file": out.name, "sha256": hashlib.sha256(out.read_bytes()).hexdigest()}
    (BASE / "corpus_checksums.json").write_text(
        json.dumps(sums, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"{len(sums)} files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
