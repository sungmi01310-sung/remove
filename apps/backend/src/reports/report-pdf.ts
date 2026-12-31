import type { ReportContent } from '@remove/shared-types';

export interface PdfText {
  pages: string[];
}
/** 공백과 줄바꿈은 PDF에서 달라질 수 있어 비교에서 뺀다 */
export const squash = (s: string): string => s.normalize('NFC').replace(/\s+/g, '');

/** 실제로 PDF를 열어 쪽마다 글자를 읽는다(서명·구조가 깨졌으면 예외) */
export async function readPdf(pdf: Buffer): Promise<PdfText> {
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(pdf), disableFontFace: true, useSystemFonts: false, verbosity: VerbosityLevel.ERRORS });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      pages.push(c.items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : '') : '')).join(''));
    }
    return { pages };
  } finally {
    await task.destroy();
  }
}

/** 문서에 반드시 있어야 하는 글자: 모든 제목·표 칸·문단·요약 값 */
export function expectedTexts(content: ReportContent): string[] {
  return content.sections.flatMap((s) => [
    s.title,
    ...s.elements.flatMap((e) => {
      if (e.type === 'TABLE') return [e.caption, ...e.columns.map((c) => c.label), ...e.rows.flat()];
      if (e.type === 'STATS') return e.items.flatMap((i) => [i.label, i.value]);
      if (e.type === 'LINE_CHART') return [e.title, e.subtitle];
      if (e.type === 'BAR_CHART') return [e.title];
      return [e.text];
    }),
  ]);
}

/**
 * PDF가 승인한 내용과 같은 문서인지 확인한다. 문제 코드를 돌려준다(본문은 로그에 남기지 않는다).
 * 긴 문단은 쪽이 나뉘며 머리말이 끼어들 수 있어 줄 단위 앞부분으로 확인한다.
 */
export async function validatePdf(pdf: Buffer, x: { content: ReportContent; reportNumber: string; version: number; period: string; maxPages: number; maxBytes: number }): Promise<{ errors: string[]; pageCount: number; missing: number }> {
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-' || !pdf.subarray(-1024).toString('latin1').includes('%%EOF')) return { errors: ['PDF_SIGNATURE'], pageCount: 0, missing: 0 };
  let text: PdfText;
  try {
    text = await readPdf(pdf);
  } catch {
    return { errors: ['PDF_PARSE'], pageCount: 0, missing: 0 };
  }
  const errors: string[] = [];
  const pageCount = text.pages.length;
  if (!pageCount) errors.push('PDF_EMPTY');
  if (pageCount > x.maxPages || pdf.byteLength > x.maxBytes) errors.push('PDF_TOO_LARGE');
  const id = squash(`${x.reportNumber} 버전 ${x.version}`);
  text.pages.forEach((p, i) => {
    const s = squash(p);
    if (!s.includes(id)) errors.push('PDF_REPORT_ID');
    if (!s.includes(`${i + 1}/${pageCount}`)) errors.push('PDF_PAGE_NUMBER');
  });
  const all = squash(text.pages.join(''));
  if (!all.includes(squash(x.period))) errors.push('PDF_PERIOD');
  const missing = expectedTexts(x.content)
    .flatMap((t) => t.split('\n'))
    .map((t) => squash(t).slice(0, 24))
    .filter((t) => t && !all.includes(t)).length;
  if (missing) errors.push('PDF_CONTENT_MISSING');
  return { errors: [...new Set(errors)], pageCount, missing };
}
