import type { AIJobStatus, KnowledgeAnswerStatus, KnowledgeCategory, KnowledgeCitationAvailability, KnowledgeRetrievalStrategy, KnowledgeVersionStatus } from "@remove/shared-types";
import type { BadgeTone } from "@/components/ui/badge";

export const CATEGORY_LABEL: Record<KnowledgeCategory, string> = {
  CAPTURE: "촬영 안내",
  RECORD: "기록 방법",
  ANALYSIS: "분석 설명",
  QUALITY: "측정 품질",
  PRIVACY: "개인정보",
  OPERATION: "운영 절차",
  TRAINING: "교육 자료",
  GLOSSARY: "용어",
  OTHER: "기타",
};
export const categoryOptions = (Object.keys(CATEGORY_LABEL) as KnowledgeCategory[]).map((value) => ({ value, label: CATEGORY_LABEL[value] }));

export const VERSION_STATUS: Record<KnowledgeVersionStatus, { label: string; tone: BadgeTone }> = {
  DRAFT: { label: "작성 중", tone: "neutral" },
  UPLOADED: { label: "처리 전", tone: "neutral" },
  VALIDATING: { label: "파일 확인 중", tone: "info" },
  PARSING: { label: "본문 추출 중", tone: "info" },
  CHUNKING: { label: "본문 나누는 중", tone: "info" },
  EMBEDDING: { label: "검색 색인 중", tone: "info" },
  INDEXING: { label: "색인 확인 중", tone: "info" },
  READY_FOR_REVIEW: { label: "검토 대기", tone: "warning" },
  PUBLISHED: { label: "공개", tone: "success" },
  SUPERSEDED: { label: "이전 버전", tone: "neutral" },
  FAILED: { label: "처리 실패", tone: "danger" },
  REVOKED: { label: "철회", tone: "danger" },
  DELETING: { label: "삭제 중", tone: "neutral" },
  DELETED: { label: "삭제됨", tone: "neutral" },
};

export const ANSWER_STATUS: Record<KnowledgeAnswerStatus, { label: string; tone: BadgeTone }> = {
  ANSWERED: { label: "문서 근거로 답변", tone: "success" },
  PARTIAL_ANSWER: { label: "일부만 확인", tone: "warning" },
  INSUFFICIENT_EVIDENCE: { label: "근거 부족", tone: "neutral" },
  CONFLICTING_EVIDENCE: { label: "문서끼리 내용이 다름", tone: "warning" },
  UNSUPPORTED_QUESTION: { label: "답변 범위 밖", tone: "neutral" },
  GENERATION_FAILED: { label: "생성 실패", tone: "danger" },
};

export const ANSWER_EXPLANATION: Partial<Record<KnowledgeAnswerStatus, string>> = {
  PARTIAL_ANSWER: "문서에서 확인한 내용만 표시합니다. 빠진 내용이 있을 수 있으니 원문을 확인해 주세요.",
  INSUFFICIENT_EVIDENCE: "등록 문서에서 답할 근거를 찾지 못했습니다. 아래 검색 결과를 직접 확인하거나 질문을 바꿔 보세요.",
  CONFLICTING_EVIDENCE: "문서마다 수치나 내용이 다릅니다. 어느 쪽이 맞는지 정하지 않고 함께 표시합니다.",
  UNSUPPORTED_QUESTION: "진단, 치료 결정, 특정 환자에 관한 판단에는 답하지 않습니다.",
  GENERATION_FAILED: "확인된 답변을 만들지 못했습니다. 아래 검색 결과를 직접 확인해 주세요.",
};

export const AVAILABILITY: Record<KnowledgeCitationAvailability, { label: string; tone: BadgeTone }> = {
  AVAILABLE: { label: "공개", tone: "success" },
  SUPERSEDED: { label: "이전 버전", tone: "warning" },
  UNAVAILABLE: { label: "사용할 수 없음", tone: "danger" },
};

export const STRATEGY_LABEL: Record<KnowledgeRetrievalStrategy, string> = {
  HYBRID_RRF_RERANK: "의미 + 단어 + 재정렬",
  HYBRID_RRF: "의미 + 단어",
  DENSE_ONLY: "의미만",
  LEXICAL_ONLY: "단어만",
};

export const REVIEW_FLAG_LABEL: Record<string, string> = {
  WEAK_TEXT_SUPPORT: "인용문과 표현 차이가 큽니다. 원문을 확인해 주세요.",
  QUOTE_LOCATION_AMBIGUOUS: "같은 문구가 여러 곳에 있어 위치를 특정하지 못했습니다.",
  LATERALITY_NOT_IN_EVIDENCE: "왼쪽·오른쪽 표기를 원문에서 확인해 주세요.",
};

export const WARNING_LABEL: Record<string, string> = {
  BLANK_PAGES: "글자가 없는 쪽이 있습니다.",
  IMAGE_ONLY_PAGES_SKIPPED: "이미지만 있는 쪽은 검색되지 않습니다(문자 인식 미지원).",
  REPEATED_HEADER_FOOTER_REMOVED: "쪽마다 반복되는 머리말·꼬리말은 검색에서 뺐습니다.",
  UNCLOSED_CODE_BLOCK: "닫히지 않은 코드 블록이 있습니다.",
  RERANKER_DISABLED: "재정렬 모델을 쓸 수 없어 기본 순서로 표시합니다.",
};

const LLM_DOWN = "답변 모델을 사용할 수 없습니다. 문서 검색 결과는 그대로 볼 수 있습니다.";
/** 답변 생성 작업의 실패 이유. 서버 메시지가 없을 때만 코드를 표시한다. */
export function answerErrorMessage(code: string | null, message: string | null): string {
  if (code && /^(LLM_|OLLAMA_|AI_SERVER_|AI_UNAVAILABLE|PROVIDER_)/.test(code) && code !== "LLM_OUTPUT_INVALID") return LLM_DOWN;
  if (code === "LLM_OUTPUT_INVALID") return "모델 출력이 정해진 형식을 지키지 않아 버렸습니다.";
  return message ?? (code ? `답변을 만들지 못했습니다(${code}).` : "답변을 만들지 못했습니다.");
}

export const isJobActive = (s: AIJobStatus) => !["SUCCEEDED", "FAILED", "CANCELLED"].includes(s);

export const pageLabel = (start: number | null, end: number | null) => (start === null ? null : end !== null && end !== start ? `${start}–${end}쪽` : `${start}쪽`);
export const versionLabel = (v: { versionNumber: number; versionLabel: string | null }) => (v.versionLabel ? `${v.versionLabel} (v${v.versionNumber})` : `v${v.versionNumber}`);
