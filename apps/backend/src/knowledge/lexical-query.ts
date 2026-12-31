/**
 * 키워드 검색용 질의 만들기.
 * PostgreSQL 'simple' 설정은 한국어 형태소를 나누지 않으므로, 질문에서 조사·의문 표현을 덜어 낸 앞부분으로 접두어 검색을 한다.
 * 형태소 분석이 아니라 규칙이다 — 불규칙 활용은 놓칠 수 있고, 그 부분은 벡터 검색이 보완한다.
 */
const TOKEN = /[\p{L}\p{N}]+(?:[.\-_][\p{L}\p{N}]+)*/gu;
const HANGUL = /^[가-힣]+$/;
/** 긴 것부터 비교한다 */
const PARTICLES = [
  '에서부터', '으로부터', '이라는', '에서는', '에서도', '으로는', '으로도', '에게서', '까지는', '부터는', '이라고', '이란', '이나', '에서', '에게', '으로', '부터', '까지', '처럼', '보다', '마다', '조차', '라는', '라고',
  '하고', '에는', '에도', '와는', '과는', '은', '는', '이', '가', '을', '를', '의', '에', '도', '만', '와', '과', '로', '란',
];
const STOPWORDS = new Set([
  '무엇', '무엇인가요', '뭐', '뭔가요', '뭐예요', '무슨', '어떤', '어떻게', '어떻게요', '어디', '언제', '누가', '왜', '얼마나', '몇', '알려줘', '알려주세요', '설명해줘', '설명해주세요', '있나요', '있는지', '있어요', '있습니까',
  '없나요', '인가요', '하나요', '되나요', '해야', '하나', '합니까', '됩니까', '됩니다', '합니다', '그리고', '또는', '그', '이', '저', '것', '수', '때', '등', '및', '대해', '대한', '관련', '경우', '하면', '되면', '위해', '좀', '제발',
]);
export const MAX_LEXICAL_TOKENS = 12;

function stem(token: string): string {
  // 숫자·영문 뒤의 조사: "2.1의", "NRS는"
  const mixed = /^([a-z0-9][a-z0-9._-]*)([가-힣]+)$/.exec(token);
  if (mixed) return PARTICLES.includes(mixed[2]!) ? mixed[1]! : token;
  if (!HANGUL.test(token) || token.length < 3) return token;
  for (const p of PARTICLES) {
    if (token.endsWith(p) && token.length - p.length >= 2) return token.slice(0, -p.length);
  }
  return token;
}

export function lexicalTokens(question: string): string[] {
  const out: string[] = [];
  for (const raw of question.normalize('NFC').toLowerCase().match(TOKEN) ?? []) {
    if (STOPWORDS.has(raw)) continue;
    const t = stem(raw);
    if (STOPWORDS.has(t) || (t.length < 2 && !/^\d$/.test(t))) continue;
    if (!out.includes(t)) out.push(t);
    if (out.length >= MAX_LEXICAL_TOKENS) break;
  }
  return out;
}

/** to_tsquery('simple', $1)에 매개변수로 넘길 문자열. 토큰은 글자·숫자·.-_만 포함하고 작은따옴표로 감싼다. 없으면 null */
export function toTsQuery(tokens: readonly string[]): string | null {
  const safe = tokens.filter((t) => /^[\p{L}\p{N}._-]+$/u.test(t));
  return safe.length ? safe.map((t) => `'${t}':*`).join(' | ') : null;
}
