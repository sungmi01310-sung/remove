import { matchesDeclaredType, sanitizeFileName } from './file-policy.js';
import { finalObjectKey, stagingObjectKey } from '../storage/storage.service.js';

describe('파일 정책 (STEP 07)', () => {
  it.each([
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\x\\video.mp4', 'video.mp4'],
    ['a\u0000b\u001f.txt', 'ab.txt'],
    ['..', null],
    ['   ', null],
  ])('표시용 파일명 정리: %s', (input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4)]);
  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0]);

  it.each([
    ['image/png', png, true],
    ['image/jpeg', jpeg, true],
    ['video/mp4', mp4, true],
    ['video/webm', webm, true],
    ['image/png', jpeg, false],
    ['video/mp4', png, false],
    ['application/x-msdownload', Buffer.from('MZ'), false],
  ])('magic bytes: %s', (mime, head, ok) => {
    expect(matchesDeclaredType(mime, head)).toBe(ok);
  });

  it('텍스트·JSON은 UTF-8·NUL 없음·JSON 파싱까지 확인한다', () => {
    const text = Buffer.from('합성 파이프라인 점검 파일');
    expect(matchesDeclaredType('text/plain', text.subarray(0, 64), text)).toBe(true);
    expect(matchesDeclaredType('text/plain', Buffer.from([0x61, 0x00]), Buffer.from([0x61, 0x00]))).toBe(false);
    expect(matchesDeclaredType('text/plain', Buffer.from([0xff, 0xfe]), Buffer.from([0xff, 0xfe]))).toBe(false);
    expect(matchesDeclaredType('application/json', Buffer.from('{"a":1}'), Buffer.from('{"a":1}'))).toBe(true);
    expect(matchesDeclaredType('application/json', Buffer.from('{a:1}'), Buffer.from('{a:1}'))).toBe(false);
  });

  it('저장 키는 서버가 만든 ID로만 구성된다(파일명 미포함)', () => {
    const org = '01940000-0000-7000-8000-00000000a001';
    const file = '01940000-0000-7000-8000-00000000f001';
    expect(finalObjectKey(org, file)).toBe(`organizations/${org}/files/${file}`);
    expect(stagingObjectKey(org, file, 'nonce_ABCDEFGHIJKLMNOP')).toBe(`staging/${org}/${file}/nonce_ABCDEFGHIJKLMNOP`);
  });
});
