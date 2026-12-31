// Worker 이미지 점검: 제품의 렌더러로 한 쪽짜리 한글 PDF를 만들어 본다(환자 자료 없음, DB·저장소 접속 없음).
// 저장소 루트: docker run --rm --init --security-opt seccomp=infrastructure/worker/chromium-seccomp.json \
//   -v ./infrastructure/worker/pdf-check.mjs:/repo/apps/backend/pdf-check.mjs:ro remove/worker:dev node pdf-check.mjs
import { ReportRenderer } from './dist/reports/report-renderer.service.js';

const renderer = new ReportRenderer({ reportBrowser: process.env.REPORT_BROWSER, reportRenderTimeoutMs: 30_000 });
try {
  const { regular } = await renderer.fonts();
  const html = `<!doctype html><html lang="ko"><style>@font-face{font-family:P;src:url(data:font/woff2;base64,${regular})}@page{size:A4}body{font-family:P}</style><p>리포트 이미지 점검</p></html>`;
  const { pdf, rendererVersion } = await renderer.render(html);
  if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('not a PDF');
  console.log(`PDF ok: ${rendererVersion}, ${pdf.length} bytes`);
} catch (error) {
  console.error('PDF failed:', error.message);
  process.exitCode = 1;
} finally {
  await renderer.close();
}
