import type { KnowledgeAnswer, KnowledgeCitation, KnowledgeDocumentView, KnowledgeThread } from "@/types/domain";
import { dayOffset, demoId } from "./constants";

/**
 * 지식 검색 시연 자료. 문서는 이 프로젝트에서 작성한 '[시연 자료]'이며 실제 의료 문헌·가이드라인이 아니다.
 * 응답은 미리 작성된 예시로, LLM·RAG를 호출하지 않는다(실제 검색은 로그인 모드의 STEP 16 API).
 */
export const demoKnowledgeDocuments: KnowledgeDocumentView[] = [
  { id: demoId(20, 1), title: "[시연 자료] 가정 운동 촬영 환경 안내", version: "v1.2", audience: "ALL", status: "APPROVED", pageCount: 6, approvedBy: "데모 치료사 A1", updatedAt: dayOffset(-20) },
  { id: demoId(20, 2), title: "[시연 자료] 팔꿈치 굽힘 동작 수행 안내", version: "v2.0", audience: "PATIENT", status: "APPROVED", pageCount: 4, approvedBy: "데모 치료사 A1", updatedAt: dayOffset(-14) },
  { id: demoId(20, 3), title: "[시연 자료] 운동 기록 데이터 해석 가이드 (치료사용)", version: "v0.9", audience: "THERAPIST", status: "APPROVED", pageCount: 12, approvedBy: "데모 치료사 A2", updatedAt: dayOffset(-9) },
  { id: demoId(20, 4), title: "[시연 자료] 보행 촬영 체크리스트", version: "v1.0", audience: "ALL", status: "APPROVED", pageCount: 3, approvedBy: "데모 치료사 A2", updatedAt: dayOffset(-30) },
  { id: demoId(20, 5), title: "[시연 자료] 세트 간 휴식 시간 기록 방법", version: "v0.1", audience: "PATIENT", status: "DRAFT", pageCount: 2, approvedBy: null, updatedAt: dayOffset(-2) },
];

const doc = (n: number) => demoKnowledgeDocuments[n - 1]!;
const cite = (n: number, page: number, excerpt: string, score: number): KnowledgeCitation => ({ documentId: doc(n).id, documentTitle: doc(n).title, documentVersion: doc(n).version, page, excerpt, score });

/** 키워드 → 미리 작성된 응답. 매칭이 없으면 NO_ANSWER, 진단·처방 요청은 BLOCKED */
export const demoKnowledgeAnswers: Array<{ keywords: string[]; answer: Omit<KnowledgeAnswer, "id" | "question" | "createdAt"> }> = [
  {
    keywords: ["카메라", "촬영", "위치", "조명"],
    answer: {
      type: "GROUNDED",
      answer: "승인된 안내 자료 기준으로, 측면 운동은 카메라를 허리 높이에 두고 몸 전체가 화면에 들어오도록 약 2m 떨어져 촬영합니다. 역광을 피하고 정면에서 빛이 들어오게 하면 인식 품질이 안정적입니다.",
      citations: [cite(1, 2, "카메라는 바닥에서 약 90~110cm 높이에 두고, 머리부터 발끝까지 화면에 들어오도록 거리를 조절합니다.", 0.82), cite(1, 4, "창문을 등지고 촬영하면 역광으로 관절 인식이 불안정해질 수 있습니다.", 0.74)],
    },
  },
  {
    keywords: ["휴식", "쉬는", "세트"],
    answer: {
      type: "GROUNDED",
      answer: "세트 사이 휴식 시간은 담당 치료사가 계획에 입력한 값을 따릅니다. 운동 화면에서 세트가 끝나면 휴식 타이머가 표시되며, 휴식 중에는 횟수를 세지 않습니다.",
      citations: [cite(2, 3, "세트 사이 휴식은 계획에 표시된 시간을 따르며, 화면의 휴식 타이머가 끝난 뒤 다음 세트를 시작합니다.", 0.79)],
    },
  },
  {
    keywords: ["오늘", "계획", "운동 뭐", "할 운동"],
    answer: {
      type: "DATA",
      answer: "오늘 등록된 운동은 3개입니다. 팔꿈치 굽힘 동작 3세트 × 10회(완료), 어깨 옆으로 들기 2세트 × 8회, 한 발 서기 3회 × 20초입니다. (시연 계획 데이터 기준)",
      citations: [],
    },
  },
  {
    keywords: ["유효 프레임", "품질", "데이터 해석", "신뢰도"],
    answer: {
      type: "GROUNDED",
      answer: "유효 프레임 비율은 전체 프레임 중 필수 관절이 기준 신뢰도 이상으로 인식된 프레임의 비율입니다. 시연 가이드에서는 60% 미만인 세션의 횟수를 확정하지 않고 '품질 미달'로 표시하도록 정의합니다.",
      citations: [cite(3, 5, "필수 랜드마크 가시성이 임계값 미만인 프레임은 유효 프레임에서 제외한다.", 0.86), cite(3, 7, "유효 프레임 비율이 0.6 미만이면 반복 횟수를 확정하지 않는다.", 0.81)],
    },
  },
];

export const BLOCKED_KEYWORDS = ["진단", "병명", "처방", "약", "수술", "질환", "병인가", "무슨 병"];

export const demoKnowledgeThreads: KnowledgeThread[] = [
  {
    id: "thread-demo-1",
    title: "촬영 위치 문의",
    updatedAt: dayOffset(-1, "21:04"),
    messages: [{ id: "msg-demo-1", question: "카메라를 어디에 두고 촬영해야 하나요?", createdAt: dayOffset(-1, "21:04"), ...demoKnowledgeAnswers[0]!.answer }],
  },
  { id: "thread-demo-2", title: "세트 간 휴식", updatedAt: dayOffset(-3, "19:10"), messages: [{ id: "msg-demo-2", question: "세트 사이에 얼마나 쉬어야 하나요?", createdAt: dayOffset(-3, "19:10"), ...demoKnowledgeAnswers[1]!.answer }] },
];
