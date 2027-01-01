import type { Readable } from 'node:stream';

/** 스트림 전체를 메모리로 읽는다. maxBytes를 넘으면 중단하고 오류를 던진다 */
export async function readStream(body: Readable, maxBytes = Infinity): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const part = Buffer.from(chunk as Uint8Array);
    total += part.length;
    if (total > maxBytes) throw new Error('stream is larger than the limit');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
