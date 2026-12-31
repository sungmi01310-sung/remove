import { type ChartLayout, layoutBarChart, layoutLineChart, refText, REPORT_CHART_COLORS as C, type ReportContent, type ReportElement, valueText } from '@remove/shared-types';

export interface ReportPrintMeta {
  reportNumber: string;
  version: number;
  kindLabel: string;
  organizationName: string;
  patientCode: string;
  patientName: string;
  period: string;
  createdAt: string;
  authorName: string;
  /** null이면 승인 전 */
  approval: { reviewerName: string; approvedAt: string } | null;
  containsSyntheticRecords: boolean;
}
export interface ReportFonts {
  regular: string;
  bold: string;
}

/** 모든 글자는 이 함수를 거친다. 문서 안의 값이 태그나 속성이 될 수 없다. */
export const esc = (s: string): string => s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);
/** CSS content 문자열 */
const css = (s: string) => `"${s.replace(/[^0-9A-Za-z가-힣 .,:()[\]~-]/g, (c) => `\\${c.codePointAt(0)!.toString(16)} `)}"`;
const ref = (refs: number[]) => (refs.length ? ` <span class="ref">[${esc(refText(refs))}]</span>` : '');

export function chartSvg(c: ChartLayout, label: string): string {
  const body = c.primitives
    .map((x) => {
      if (x.t === 'line') return `<line x1="${x.x1}" y1="${x.y1}" x2="${x.x2}" y2="${x.y2}" stroke="${x.role === 'axis' ? C.axis : C.grid}"/>`;
      if (x.t === 'path') return `<path d="${x.d}" fill="none" stroke="${C.series}" stroke-width="1.6" stroke-linejoin="round"/>`;
      if (x.t === 'circle') return `<circle cx="${x.cx}" cy="${x.cy}" r="${x.r}" fill="${x.hollow ? '#fff' : C.series}" stroke="${x.hollow ? C.series : '#fff'}" stroke-width="1.2"/>`;
      if (x.t === 'rect') return `<rect x="${x.x}" y="${x.y}" width="${x.width}" height="${x.height}" rx="1.5" fill="${C.series}"/>`;
      return `<text x="${x.x}" y="${x.y}" text-anchor="${x.anchor}" font-size="${x.role === 'value' ? 9.5 : 8.5}" font-weight="${x.role === 'value' ? 700 : 400}" fill="${x.role === 'value' ? C.value : C.tick}">${esc(x.text)}</text>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${c.width}" height="${c.height}" viewBox="0 0 ${c.width} ${c.height}" role="img" aria-label="${esc(label)}">${body}</svg>`;
}

const ORIGIN = { AI_ASSISTED: 'AI 보조', APPROVED_RECORD: '', TEMPLATE: '', THERAPIST: '' } as const;
function element(e: ReportElement): string {
  switch (e.type) {
    case 'HEADING':
      return `<h3>${esc(e.text)}</h3>`;
    case 'PARAGRAPH':
      return `<p class="${e.label ? 'labelled' : ''}">${e.label ? `<b>${esc(e.label)}</b>` : ''}<span class="body">${ORIGIN[e.origin] ? `<span class="tag">${ORIGIN[e.origin]}</span> ` : ''}${esc(e.text)}${ref(e.refs)}</span></p>`;
    case 'STATS':
      return `<dl class="stats">${e.items.map((i) => `<div><dt>${esc(i.label)}</dt><dd>${esc(i.value)}</dd></div>`).join('')}</dl>`;
    case 'TABLE':
      return `<table><caption>${esc(e.caption)}</caption><colgroup>${e.columns.map((c) => `<col${c.width ? ` style="width:${Number(c.width)}%"` : ''}>`).join('')}</colgroup><thead><tr>${e.columns.map((c) => `<th scope="col" class="${c.align}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${e.rows
        .map((r) => `<tr>${r.map((v, i) => `<td class="${e.columns[i]!.align}">${esc(v)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    case 'LINE_CHART':
      return `<figure><figcaption><b>${esc(e.title)}</b><span>${esc(e.subtitle)}${ref(e.refs)}</span></figcaption>${chartSvg(layoutLineChart(e.points, (v) => valueText(v, e.unit, e.precision), e.precision), `${e.title} 변화`)}</figure>`;
    case 'BAR_CHART':
      return `<figure class="wide"><figcaption><b>${esc(e.title)}</b></figcaption>${chartSvg(layoutBarChart(e.bars), e.title)}</figure>`;
    case 'WARNING':
      return `<p class="warning">${esc(e.text)}</p>`;
    case 'NOTE':
      return `<p class="note">${esc(e.text)}</p>`;
  }
}
/** 이어지는 선 그래프는 두 개씩 나란히 둔다 */
function elements(list: ReportElement[]): string {
  let out = '';
  for (let i = 0; i < list.length; i++) {
    if (list[i]!.type !== 'LINE_CHART') out += element(list[i]!);
    else {
      let j = i;
      while (list[j]?.type === 'LINE_CHART') j++;
      for (let k = i; k < j; k += 2) out += `<div class="charts">${list.slice(k, Math.min(j, k + 2)).map(element).join('')}</div>`;
      i = j - 1;
    }
  }
  return out;
}

/**
 * 문서 내용 → 인쇄용 HTML. 스크립트·외부 주소가 없고, CSP로 글꼴(data:) 말고는 아무것도 불러오지 못한다.
 * 내용은 정해진 요소만 담기므로 사용자 입력이나 모델 출력이 HTML로 해석되지 않는다.
 */
export function reportHtml(content: ReportContent, m: ReportPrintMeta, fonts: ReportFonts): string {
  const state = m.approval ? '' : ' · 검토 전 초안';
  // 숫자 폭 맞춤(tabular-nums)은 쓰지 않는다. PDF에서 그 숫자는 글자로 읽히지 않아 복사·검색·화면낭독이 안 된다
  const style = `
@font-face{font-family:Report;font-weight:400;src:url(data:font/woff2;base64,${fonts.regular}) format("woff2")}
@font-face{font-family:Report;font-weight:700;src:url(data:font/woff2;base64,${fonts.bold}) format("woff2")}
@page{size:A4;margin:20mm 15mm 15mm;font-family:Report;
 @top-left{content:${css(`${m.kindLabel}${state}`)};font:8pt Report;color:#55657A}
 @top-right{content:${css(`${m.reportNumber} 버전 ${m.version}`)};font:8pt Report;color:#55657A}
 @bottom-left{content:${css(`${m.containsSyntheticRecords ? '가상 기록 · ' : ''}RE:MOVE 프로토타입 문서. 진단서나 공식 의무기록이 아닙니다.`)};font:8pt Report;color:#55657A}
 @bottom-right{content:counter(page) " / " counter(pages);font:8pt Report;color:#55657A}}
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:9.5pt/1.55 Report;color:#12243B;word-break:keep-all;overflow-wrap:anywhere}
h1{font-size:19pt;line-height:1.3;margin:0 0 3mm}
h2{font-size:13pt;margin:6mm 0 2.5mm;padding-bottom:1.2mm;border-bottom:.4mm solid #1664E8;break-after:avoid}
h3{font-size:10pt;margin:4mm 0 1mm;break-after:avoid}
p{margin:0 0 2mm;orphans:2;widows:2}
.body{white-space:pre-line}
.labelled{display:grid;grid-template-columns:27mm 1fr;gap:2mm;margin-bottom:1.2mm}
.meta{display:grid;grid-template-columns:repeat(2,1fr);gap:1mm 8mm;margin:0;padding:3.5mm 4mm;background:#F4F7FB;border-radius:1.5mm}
.meta div{display:flex;gap:3mm}.meta dt{width:20mm;flex:none;color:#55657A}.meta dd{margin:0;font-weight:700}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin:0 0 3mm;break-inside:avoid}
.stats div{border-left:.6mm solid #1664E8;padding-left:2.5mm}.stats dt{color:#55657A;font-size:8.5pt}.stats dd{margin:0;font-size:13pt;font-weight:700}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 3.5mm;font-size:8.3pt;line-height:1.4}
caption{text-align:left;font-weight:700;font-size:9.5pt;padding:1.5mm 0;break-after:avoid}
thead{display:table-header-group;break-after:avoid}tr{break-inside:avoid}tbody tr:nth-child(-n+2){break-before:avoid}
th{background:#EAF1FD;font-weight:700}th,td{padding:1.1mm 1.4mm;border-bottom:.2mm solid #DCE4EE;vertical-align:top;text-align:left}
.right{text-align:right}
.charts{display:grid;grid-template-columns:repeat(2,1fr);gap:4mm;margin-bottom:3mm;break-inside:avoid}
figure{margin:0;break-inside:avoid}figure svg{width:100%;height:auto;display:block}svg text{font-family:Report}
figcaption{font-size:8.5pt;line-height:1.35}figcaption b{display:block}figcaption span{color:#55657A}
.wide{margin-bottom:3mm}
.note{color:#55657A;font-size:8.5pt}
.warning{padding:2mm 3mm;border:.3mm solid #C77700;border-radius:1mm;color:#8A5200;font-weight:700}
.ref{color:#1664E8;font-size:7.5pt}.tag{font-size:7.5pt;border:.2mm solid #55657A;border-radius:.8mm;padding:0 1mm;color:#55657A}
.draft{display:inline-block;margin:0 0 2mm;padding:1mm 3mm;border:.4mm solid #B42318;color:#B42318;font-weight:700}
.review{margin-top:4mm;padding:2.5mm 4mm;border:.2mm solid #DCE4EE;break-inside:avoid}`;
  const row = (k: string, v: string) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"><title>${esc(`${content.title} ${m.reportNumber}`)}</title><style>${style}</style></head><body>
<header>${m.approval ? '' : '<p class="draft">검토 전 초안</p>'}<h1>${esc(content.title)}</h1><dl class="meta">${row('환자', `${m.patientName} (${m.patientCode})`)}${row('기간', m.period)}${row('기관', m.organizationName)}${row('작성', `${m.authorName} · ${m.createdAt}`)}${row('리포트 번호', m.reportNumber)}${row('버전', String(m.version))}</dl></header>
${content.sections.map((s) => `<section><h2>${esc(s.title)}</h2>${elements(s.elements)}</section>`).join('\n')}
<section class="review"><p><b>검토 정보</b></p><p>${m.approval ? `승인: ${esc(m.approval.reviewerName)} · ${esc(m.approval.approvedAt)}. 내용을 확인한 치료사가 승인했습니다.` : '아직 치료사가 검토하지 않았습니다.'}</p><p class="note">이 문서는 연구·시연용 프로토타입이 만든 기록 정리입니다. 전자서명이나 법적 효력이 없으며, 의료기관이 발급하는 진단서·소견서·의무기록 사본을 대신하지 않습니다.</p></section>
</body></html>`;
}
