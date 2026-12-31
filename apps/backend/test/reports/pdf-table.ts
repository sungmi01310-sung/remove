/** PDF의 구조 태그(화면 낭독기가 쓰는 표 정보)를 따라가 표를 칸 단위로 읽는다. 제품의 PDF 확인 코드와 따로 만들었다. */
interface Node {
  role?: string;
  children?: Node[];
  type?: string;
  id?: string;
}
const clean = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

export async function pdfTables(pdf: Buffer): Promise<string[][][]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(pdf), disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const tables: string[][][] = [];
  try {
    const doc = await task.promise;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const text = new Map<string, string>();
      const open: (string | null)[] = [];
      for (const item of (await page.getTextContent({ includeMarkedContent: true })).items as { type?: string; id?: string; str?: string; hasEOL?: boolean }[]) {
        if (item.type?.startsWith('beginMarkedContent')) open.push(item.id ?? null);
        else if (item.type === 'endMarkedContent') open.pop();
        else {
          const id = open.findLast((x) => x);
          if (id) text.set(id, (text.get(id) ?? '') + item.str + (item.hasEOL ? ' ' : ''));
        }
      }
      const read = (x: Node): string => (x.type === 'content' ? (text.get(x.id!) ?? '') : (x.children ?? []).map(read).join(''));
      const rows = (x: Node): string[][] => (x.role === 'TR' ? [(x.children ?? []).map((c) => clean(read(c)))] : (x.children ?? []).flatMap(rows));
      const walk = (x: Node): void => {
        // 쪽을 넘는 표는 쪽마다 표 전체가 나오고, 다른 쪽에 있는 행은 비어 있다
        if (x.role === 'Table') tables.push(rows(x).filter((r) => r.some((c) => c)));
        else x.children?.forEach(walk);
      };
      const tree = (await page.getStructTree()) as Node | null;
      if (tree) walk(tree);
    }
  } finally {
    await task.destroy();
  }
  return tables;
}
