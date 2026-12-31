import type { AIJobType, KnowledgeSourceFormat } from '@remove/shared-types';

/**
 * 허용된 임베딩 모델(키 = id@revision 앞 12자리). apps/ai-server/app/rag/model_manifest.json과 같아야 한다(spec에서 비교).
 * SQL의 model_key·차원은 이 상수에서만 나온다 — 사용자 입력이나 DB 값을 SQL 문자열로 만들지 않는다.
 */
export const EMBEDDING_MODELS = {
  'multilingual-e5-small': { modelId: 'multilingual-e5-small', modelKey: 'multilingual-e5-small@614241f622f5', dimension: 384 },
  'multilingual-e5-base': { modelId: 'multilingual-e5-base', modelKey: 'multilingual-e5-base@d12875059715', dimension: 768 },
  'bge-m3': { modelId: 'bge-m3', modelKey: 'bge-m3@5617a9f61b02', dimension: 1024 },
} as const;
export type EmbeddingModelId = keyof typeof EMBEDDING_MODELS;
export interface EmbeddingModel {
  modelId: string;
  modelKey: string;
  dimension: number;
}

export const embeddingModel = (modelId: string): EmbeddingModel | null => (Object.hasOwn(EMBEDDING_MODELS, modelId) ? EMBEDDING_MODELS[modelId as EmbeddingModelId] : null);
export const embeddingModelByKey = (key: string): EmbeddingModel | null => Object.values(EMBEDDING_MODELS).find((m) => m.modelKey === key) ?? null;

/** 후보 수: 벡터 20 + 키워드 20 → 합친 뒤 AI 서버에서 순위 결합·재정렬 */
export const DENSE_TOP = 20;
export const LEXICAL_TOP = 20;
export const HNSW_EF_SEARCH = 100;

/** 문서 임베딩 한 번에 보내는 조각 수(AI 서버 요청 상한 32) */
export const EMBED_BATCH = 16;
export const MAX_CHUNKS_PER_VERSION = 5000;

export const KNOWLEDGE_JOB_TYPES = ['KNOWLEDGE_INDEXING', 'KNOWLEDGE_EMBEDDING_REBUILD', 'KNOWLEDGE_ANSWER_GENERATION'] as const satisfies readonly AIJobType[];
export type KnowledgeJobType = (typeof KNOWLEDGE_JOB_TYPES)[number];
export const isKnowledgeJobType = (t: string): t is KnowledgeJobType => (KNOWLEDGE_JOB_TYPES as readonly string[]).includes(t);

export const SOURCE_FORMAT_BY_MIME: Record<string, KnowledgeSourceFormat> = {
  'application/pdf': 'PDF',
  'text/markdown': 'MARKDOWN',
  'text/plain': 'TXT',
};

/** 공용 문서 공개와 모델 전환이 서로를 놓치지 않게 직렬화하는 advisory lock */
export const GLOBAL_CORPUS_LOCK = 1_600_001;

/** 문서 처리 실패 사유의 사용자 안내(고정 문구 — 문서 내용·내부 오류 없음) */
export const KNOWLEDGE_ERROR_MESSAGES: Record<string, string> = {
  SCANNED_DOCUMENT_UNSUPPORTED: '글자 정보가 없는 스캔 문서입니다. 텍스트를 선택할 수 있는 PDF로 다시 등록해 주세요.',
  PDF_ENCRYPTED: '암호가 걸린 PDF는 처리할 수 없습니다.',
  PDF_CORRUPTED: 'PDF 파일이 손상되었습니다.',
  PDF_SIGNATURE_INVALID: 'PDF 형식이 아닙니다.',
  TEXT_ENCODING_INVALID: 'UTF-8로 저장된 텍스트 파일만 처리할 수 있습니다.',
  DOCUMENT_EMPTY: '문서에서 본문을 찾지 못했습니다.',
  DOCUMENT_TOO_MANY_PAGES: '쪽수가 허용 범위를 넘었습니다.',
  DOCUMENT_TOO_LONG: '본문 길이가 허용 범위를 넘었습니다.',
  DOCUMENT_TOO_LARGE: '파일 크기가 허용 범위를 넘었습니다.',
  DOCUMENT_TOO_MANY_CHUNKS: '본문이 너무 길어 처리할 수 없습니다. 문서를 나누어 등록해 주세요.',
  DOCUMENT_FORMAT_UNSUPPORTED: '지원하지 않는 문서 형식입니다.',
  PARSER_TIMEOUT: '문서를 읽는 시간이 제한을 넘었습니다.',
  PARSER_MEMORY_LIMIT: '문서를 읽는 데 필요한 메모리가 제한을 넘었습니다.',
  PARSER_FAILED: '문서를 읽지 못했습니다. 파일을 확인해 주세요.',
  PARSER_PROCESS_FAILED: '문서 처리 프로그램을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  PROCESSING_INTERRUPTED: '문서 처리가 중단되었습니다. 다시 처리해 주세요.',
  KNOWLEDGE_VERSION_CHANGED: '처리 중 문서 상태가 바뀌어 중단했습니다.',
  KNOWLEDGE_PERMISSION_REVOKED: '문서 관리 권한이 없어 처리를 중단했습니다.',
  KNOWLEDGE_DISABLED: '지식 검색 기능이 꺼져 있습니다.',
  KNOWLEDGE_MODEL_UNAVAILABLE: '검색 모델을 사용할 수 없습니다.',
  KNOWLEDGE_UNAVAILABLE: 'AI 서버의 지식 검색 기능이 꺼져 있습니다.',
  EMBEDDING_MODEL_KEY_MISMATCH: '설치된 검색 모델이 색인에 쓴 모델과 다릅니다.',
  LLM_PROVIDER_UNAVAILABLE: '답변 생성 모델을 사용할 수 없습니다. 검색 결과는 계속 볼 수 있습니다.',
  LLM_MODEL_NOT_ALLOWED: '허용되지 않은 답변 생성 모델입니다.',
  KNOWLEDGE_SOURCES_CHANGED: '답변을 만드는 동안 근거 문서의 공개 상태가 바뀌었습니다. 다시 질문해 주세요.',
  INFERENCE_TIMEOUT: '제한 시간 안에 답변을 만들지 못했습니다.',
  AI_SERVER_UNREACHABLE: 'AI 서버에 연결할 수 없습니다.',
  AI_SERVER_TIMEOUT: 'AI 서버 응답 시간이 초과되었습니다.',
  CAPACITY_EXCEEDED: '다른 AI 작업이 실행 중입니다. 잠시 후 다시 시도해 주세요.',
};
export const knowledgeErrorMessage = (code: string | null) => (code ? (KNOWLEDGE_ERROR_MESSAGES[code] ?? '작업을 완료하지 못했습니다.') : null);
