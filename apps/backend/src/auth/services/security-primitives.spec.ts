import type { AppConfigService } from '../../config/app-config.service.js';
import { ANONYMOUS_BINDING, CsrfService } from './csrf.service.js';
import { checkPasswordPolicy, hashPassword, PasswordService } from './password.service.js';
import { generateOpaqueToken, sha256Hex } from './token.service.js';

const config = { csrfSecret: 'unit-csrf-secret-0123456789abcdefghijklmn' } as unknown as AppConfigService;

describe('CsrfService (세션 결합 Signed Double-Submit)', () => {
  const csrf = new CsrfService(config);

  it('발급한 토큰은 결합 값(세션 ID)을 돌려준다', () => {
    expect(csrf.parse(csrf.issue('session-123'))).toBe('session-123');
    expect(csrf.parse(csrf.issue(ANONYMOUS_BINDING))).toBe(ANONYMOUS_BINDING);
  });

  it('결합 값을 바꾸면(다른 세션으로 위조) 검증 실패', () => {
    const [nonce, , mac] = csrf.issue('session-A').split('.');
    expect(csrf.parse(`${nonce}.session-B.${mac}`)).toBeNull();
  });

  it('다른 키로 서명한 토큰·형식 오류·과도한 길이는 거부', () => {
    const other = new CsrfService({ csrfSecret: 'another-secret-0123456789abcdefghijklmnop' } as unknown as AppConfigService);
    expect(csrf.parse(other.issue('s'))).toBeNull();
    expect(csrf.parse('a.b')).toBeNull();
    expect(csrf.parse(undefined)).toBeNull();
    expect(csrf.parse('x'.repeat(300))).toBeNull();
  });

  it('매번 다른 nonce', () => {
    expect(csrf.issue('s')).not.toBe(csrf.issue('s'));
  });
});

describe('비밀번호 정책 (NIST 800-63B 방식)', () => {
  it.each([
    ['14자', 'a'.repeat(14), false],
    ['15자', 'a'.repeat(15), true],
    ['한글 15자(바이트 아닌 글자 수)', '가'.repeat(15), true],
    ['128자', 'a'.repeat(128), true],
    ['129자', 'a'.repeat(129), false],
    ['이모지 128자(정확히 512바이트, 경계 허용)', '😀'.repeat(128), true],
    ['제어 문자 포함', `${'a'.repeat(15)}\u0000`, false],
    ['조합 강제 없음(소문자만)', 'onlylowercaseletters', true],
  ])('%s → %s', (_n, pw, ok) => {
    expect(checkPasswordPolicy(pw).ok).toBe(ok);
  });
});

describe('PasswordService', () => {
  const svc = new PasswordService();
  beforeAll(() => svc.onModuleInit());

  it('Argon2id(m=64MiB,t=3,p=1) 해시, 원문 미포함, 매번 다른 salt', async () => {
    const a = await hashPassword('correct horse battery staple');
    const b = await hashPassword('correct horse battery staple');
    expect(a).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('correct horse');
    expect(await svc.verify('correct horse battery staple', a)).toBe(true);
    expect(await svc.verify('correct horse battery stapl', a)).toBe(false);
    expect(svc.needsRehash(a)).toBe(false);
  });

  it('앞뒤 공백을 제거하지 않는다 / NFC 정규화로 같은 글자는 같은 비밀번호', async () => {
    const h = await hashPassword(' spaced passphrase here ');
    expect(await svc.verify('spaced passphrase here', h)).toBe(false);
    const nfd = '\u1100\u1161\u11A8 비밀번호입니다 정말로요'; // 조합형 '각'
    const nfc = nfd.normalize('NFC');
    expect(await svc.verify(nfc, await hashPassword(nfd))).toBe(true);
  });

  it('해시가 없는 계정은 false(더미 검증 수행)', async () => {
    expect(await svc.verify('anything at all here', null)).toBe(false);
  });

  it('bcrypt 해시: 72바이트 초과 입력은 검증하지 않는다(묵시적 절단 금지)', async () => {
    const bcrypt = (await import('bcryptjs')).default;
    const long = 'a'.repeat(72);
    const h = await bcrypt.hash(long, 4);
    expect(await svc.verify(long, h)).toBe(true);
    expect(await svc.verify(`${long}EXTRA`, h)).toBe(false); // bcrypt 자체는 true를 돌려줄 입력
    expect(svc.needsRehash(h)).toBe(true);
  });
});

describe('토큰 유틸', () => {
  it('불투명 토큰은 256비트 base64url, 해시는 SHA-256 hex', () => {
    const t = generateOpaqueToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sha256Hex(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(generateOpaqueToken()).not.toBe(t);
  });
});
