import { NOTE_FACT_CATEGORIES, THERAPY_NOTE_CONTRACT_KEYS, THERAPY_NOTE_SECTIONS } from '@remove/shared-types';

/** STEP 15 작업 생성 시 고정한 값 + 실제로 보낸 입력(세그먼트 번호) */
export interface ExpectedTherapyNote {
  consultationId: string;
  transcriptId: string;
  transcriptRevision: number;
  inputHash: string;
  modelId: string;
  promptVersion: string;
  segmentIndexes: ReadonlySet<number>;
  /** 개발·테스트 환경에서만 true. production에서는 Mock 결과를 저장하지 않는다 */
  allowMock: boolean;
}

const HEX64 = /^[0-9a-f]{64}$/;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const FACT_ID = /^F[0-9]{3,4}$/;
const CATEGORIES = new Set<string>(NOTE_FACT_CATEGORIES);
const LATERALITY = new Set(['LEFT', 'RIGHT', 'BILATERAL', 'NOT_STATED']);
const SPEAKERS = new Set(['PATIENT', 'THERAPIST', 'UNKNOWN']);
/** 서버 SOAP 조립 규칙(AI 서버 app/llm/soap.py와 같음) — 섹션별 허용 사실 범주. 평가(A)는 치료사가 말한 평가만 */
export const NOTE_SECTION_OF: Record<string, string> = {
  CHIEF_COMPLAINT: 'subjective', SYMPTOM: 'subjective', PAIN: 'subjective', FUNCTIONAL_LIMITATION: 'subjective', DAILY_ACTIVITY: 'subjective',
  HOME_EXERCISE_ADHERENCE: 'subjective', PATIENT_GOAL: 'subjective', MEDICATION_MENTIONED: 'subjective',
  EXERCISE_PERFORMED: 'objective', THERAPIST_OBSERVATION: 'objective', MEASUREMENT_STATED: 'objective',
  THERAPIST_ASSESSMENT_STATED: 'assessment', THERAPIST_INSTRUCTION: 'plan', FOLLOW_UP: 'plan',
};

const K = THERAPY_NOTE_CONTRACT_KEYS;
const keySet = (k: readonly string[]) => new Set(k);
const TOP = keySet(K.TherapyNoteGenerationOutput);
const PROVIDER = keySet(K.LlmProviderInfo);
const FACT = keySet(K.ExtractedFact);
const EVIDENCE = keySet(K.EvidenceSpan);
const REJECTED = keySet(K.RejectedFact);
const ITEM = keySet(K.SoapItemOut);
const SECTION = keySet(K.SoapSectionOut);
const SUMMARY = keySet(K.ValidationSummary);
const TOKENS = keySet(K.TokenUsage);
const FLAG = keySet(K.InputFlag);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (o: Record<string, unknown>, allowed: Set<string>) => Object.keys(o).every((k) => allowed.has(k)) && [...allowed].every((k) => k in o);
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length >= 1 && v.length <= max;
const nonNegInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const codes = (v: unknown, max = 200) => Array.isArray(v) && v.length <= max && v.every((c) => typeof c === 'string' && CODE.test(c));

function evidenceOk(list: unknown, idx: ReadonlySet<number>, min: number): boolean {
  if (!Array.isArray(list) || list.length < min || list.length > 8) return false;
  return list.every((e) => isObj(e) && exact(e, EVIDENCE) && nonNegInt(e.segmentIndex) && idx.has(e.segmentIndex as number) && text(e.quote, 500));
}

/** 실패 사유 코드(null = 통과). 사유는 로그용이며 일지 내용은 포함하지 않는다 */
export function validateTherapyNote(v: unknown, exp: ExpectedTherapyNote): string | null {
  if (!isObj(v) || !exact(v, TOP)) return 'NOTE_SHAPE';
  if (v.schemaVersion !== '1.0' || v.engineName !== 'therapy-note-generation' || !text(v.engineVersion, 40)) return 'NOTE_ENGINE';
  if (v.consultationId !== exp.consultationId || v.transcriptId !== exp.transcriptId || v.transcriptRevision !== exp.transcriptRevision) return 'NOTE_INPUT_MISMATCH';
  if (v.inputHash !== exp.inputHash) return 'NOTE_INPUT_HASH_MISMATCH';
  if (v.promptTemplateId !== 'therapy-note-extraction' || v.promptVersion !== exp.promptVersion || typeof v.promptHash !== 'string' || !HEX64.test(v.promptHash)) return 'NOTE_PROMPT';
  if (!isObj(v.generationConfig) || typeof v.generationConfigHash !== 'string' || !HEX64.test(v.generationConfigHash)) return 'NOTE_GENERATION_CONFIG';
  if (v.reviewRequired !== true || v.draft !== true) return 'NOTE_NOT_DRAFT';
  if (!nonNegInt(v.chunkCount) || (v.chunkCount as number) < 1 || !nonNegInt(v.llmCallCount) || (v.llmCallCount as number) < 1) return 'NOTE_COUNTS';

  const p = v.provider;
  if (!isObj(p) || !exact(p, PROVIDER)) return 'NOTE_PROVIDER';
  if (p.providerType !== 'OLLAMA' && p.providerType !== 'MOCK') return 'NOTE_PROVIDER';
  if (p.isMock !== (p.providerType === 'MOCK') || p.modelId !== exp.modelId) return 'NOTE_PROVIDER';
  if (p.isMock) {
    if (!exp.allowMock) return 'NOTE_MOCK_NOT_ALLOWED';
    if (p.modelDigest !== null) return 'NOTE_MOCK_WITH_DIGEST';
  } else if (typeof p.modelDigest !== 'string' || !HEX64.test(p.modelDigest)) {
    return 'NOTE_MODEL_DIGEST';
  }

  const t = v.tokenUsage;
  if (!isObj(t) || !exact(t, TOKENS) || t.estimationMethod !== 'UTF8_BYTES_DIV_2' || !nonNegInt(t.estimatedInputTokens)) return 'NOTE_TOKENS';
  if ((t.promptTokens !== null && !nonNegInt(t.promptTokens)) || (t.completionTokens !== null && !nonNegInt(t.completionTokens))) return 'NOTE_TOKENS';
  if (p.isMock && (t.promptTokens !== null || t.completionTokens !== null)) return 'NOTE_MOCK_TOKENS';

  if (!Array.isArray(v.facts) || v.facts.length > 400) return 'NOTE_FACTS';
  const factCategory = new Map<string, string>();
  for (const f of v.facts as unknown[]) {
    if (!isObj(f) || !exact(f, FACT)) return 'NOTE_FACT_SHAPE';
    if (typeof f.factId !== 'string' || !FACT_ID.test(f.factId) || factCategory.has(f.factId)) return 'NOTE_FACT_ID';
    if (typeof f.category !== 'string' || !CATEGORIES.has(f.category)) return 'NOTE_FACT_CATEGORY';
    if (!text(f.statement, 500) || (f.bodyPart !== null && !text(f.bodyPart, 40))) return 'NOTE_FACT_TEXT';
    if (typeof f.laterality !== 'string' || !LATERALITY.has(f.laterality) || typeof f.negated !== 'boolean') return 'NOTE_FACT_CRITICAL';
    if (f.painScore !== null && !(nonNegInt(f.painScore) && (f.painScore as number) <= 10)) return 'NOTE_FACT_PAIN';
    if (typeof f.speaker !== 'string' || !SPEAKERS.has(f.speaker)) return 'NOTE_FACT_SPEAKER';
    if (!evidenceOk(f.evidence, exp.segmentIndexes, 1)) return 'NOTE_FACT_EVIDENCE';
    if (f.validationStatus !== 'ACCEPTED' && f.validationStatus !== 'NEEDS_REVIEW') return 'NOTE_FACT_STATUS';
    if (!codes(f.validationFlags, 30) || (f.validationStatus === 'ACCEPTED') !== ((f.validationFlags as string[]).length === 0)) return 'NOTE_FACT_FLAGS';
    factCategory.set(f.factId, f.category);
  }

  const soap = v.soap;
  if (!isObj(soap) || !exact(soap, new Set(THERAPY_NOTE_SECTIONS))) return 'NOTE_SOAP_SHAPE';
  for (const key of THERAPY_NOTE_SECTIONS) {
    const sec = soap[key];
    if (!isObj(sec) || !exact(sec, SECTION) || !Array.isArray(sec.items)) return 'NOTE_SECTION_SHAPE';
    if (sec.status !== 'DOCUMENTED' && sec.status !== 'NOT_DOCUMENTED') return 'NOTE_SECTION_STATUS';
    if ((sec.status === 'DOCUMENTED') !== sec.items.length > 0) return 'NOTE_SECTION_STATUS';
    for (const item of sec.items as unknown[]) {
      if (!isObj(item) || !exact(item, ITEM) || !text(item.text, 600) || typeof item.needsReview !== 'boolean') return 'NOTE_ITEM_SHAPE';
      if (!Array.isArray(item.factIds) || item.factIds.length < 1) return 'NOTE_ITEM_FACTS';
      for (const id of item.factIds as unknown[]) {
        const cat = typeof id === 'string' ? factCategory.get(id) : undefined;
        // 섹션과 사실 범주가 서버 조립 규칙과 다르면 거부(예: 시스템이 만든 평가 문장)
        if (!cat || NOTE_SECTION_OF[cat] !== key) return 'NOTE_ITEM_SECTION_MISMATCH';
      }
      if (!evidenceOk(item.evidence, exp.segmentIndexes, 1)) return 'NOTE_ITEM_EVIDENCE';
    }
  }

  if (!Array.isArray(v.rejectedFacts) || v.rejectedFacts.length > 400) return 'NOTE_REJECTED';
  for (const r of v.rejectedFacts as unknown[]) {
    if (!isObj(r) || !exact(r, REJECTED)) return 'NOTE_REJECTED_SHAPE';
    if (r.category !== null && (typeof r.category !== 'string' || !CATEGORIES.has(r.category))) return 'NOTE_REJECTED_SHAPE';
    if (typeof r.statement !== 'string' || r.statement.length > 500 || !codes(r.reasons, 20) || (r.reasons as string[]).length < 1) return 'NOTE_REJECTED_SHAPE';
    // 거절된 후보의 근거는 존재하지 않는 세그먼트를 가리킬 수 있다(그래서 거절됨) — 형식만 확인
    if (!Array.isArray(r.evidence) || r.evidence.length > 8 || !r.evidence.every((e) => isObj(e) && exact(e, EVIDENCE) && nonNegInt(e.segmentIndex) && typeof e.quote === 'string' && e.quote.length <= 500)) {
      return 'NOTE_REJECTED_SHAPE';
    }
  }
  if (!Array.isArray(v.inputFlags) || !v.inputFlags.every((f) => isObj(f) && exact(f, FLAG) && nonNegInt(f.segmentIndex) && exp.segmentIndexes.has(f.segmentIndex as number) && typeof f.flag === 'string' && CODE.test(f.flag))) {
    return 'NOTE_INPUT_FLAGS';
  }
  if (!codes(v.warnings, 30)) return 'NOTE_WARNINGS';
  const s = v.validationSummary;
  if (!isObj(s) || !exact(s, SUMMARY) || !Object.values(s).every(nonNegInt)) return 'NOTE_SUMMARY';
  if (!isObj(v.timings) || !Object.values(v.timings).every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return 'NOTE_TIMINGS';
  return null;
}
