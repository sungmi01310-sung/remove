import { createCanvas } from '@napi-rs/canvas';

export interface PageImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  png: () => Buffer;
}
/** PDF 쪽을 그림으로 그린다(사람 확인과 여백·넘침 검사용) */
export async function pdfImages(pdf: Buffer, scale = 1.4): Promise<PageImage[]> {
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(pdf), verbosity: VerbosityLevel.ERRORS });
  try {
    const doc = await task.promise;
    const out: PageImage[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const v = page.getViewport({ scale });
      const canvas = createCanvas(Math.round(v.width), Math.round(v.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas: canvas as never, canvasContext: ctx as never, viewport: v }).promise;
      out.push({ width: canvas.width, height: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, png: () => canvas.toBuffer('image/png') });
    }
    return out;
  } finally {
    await task.destroy();
  }
}
