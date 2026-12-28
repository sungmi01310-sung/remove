/**
 * Demo 구현: src/mocks 픽스처를 반환한다. 네트워크·저장소에 접근하지 않는다.
 * 반환 값은 복사본(structuredClone)이므로 화면에서 수정해도 픽스처 원본이 바뀌지 않는다.
 */
import { demoAdminUsers, demoAuditLogs, demoModels, demoOrganizations } from "@/mocks/admin";
import { demoAIJobs } from "@/mocks/ai-jobs";
import { demoPostureAssessments } from "@/mocks/assessments";
import { DEMO_NOW } from "@/mocks/constants";
import { demoConsultations } from "@/mocks/consultations";
import { demoGaitAnalyses } from "@/mocks/gait-results";
import { BLOCKED_KEYWORDS, demoKnowledgeAnswers, demoKnowledgeDocuments, demoKnowledgeThreads } from "@/mocks/knowledge";
import { demoMotionSessions } from "@/mocks/motion-sessions";
import { demoPatients } from "@/mocks/patients";
import { demoExerciseTemplates, demoRehabPlans } from "@/mocks/rehab-plans";
import { demoReports } from "@/mocks/reports";
import { demoFeedback, demoNotifications, demoSchedules } from "@/mocks/schedules";
import { demoTherapists } from "@/mocks/therapists";
import { demoTherapyNotes } from "@/mocks/therapy-notes";
import type { KnowledgeAnswer } from "@/types/domain";
import type { Repositories } from "./types";

const clone = <T,>(v: T): T => structuredClone(v);
const ok = async <T,>(v: T): Promise<T> => clone(v);
const byId = <T extends { id: string }>(list: T[], id: string) => ok(list.find((x) => x.id === id) ?? null);

let answerSeq = 0;

/** 질문 분류(데모 규칙): 진단·처방 요청 차단 → 키워드 매칭 → 근거 없음 */
export function answerDemoQuestion(question: string): KnowledgeAnswer {
  const q = question.trim();
  const base = { id: `demo-answer-${++answerSeq}`, question: q, createdAt: DEMO_NOW };
  if (BLOCKED_KEYWORDS.some((k) => q.includes(k))) {
    return {
      ...base,
      type: "BLOCKED",
      answer: "진단·처방·약물에 관한 질문에는 답변하지 않습니다. 증상이나 치료 방법은 담당 치료사 또는 의료진과 상담해 주세요.",
      citations: [],
    };
  }
  const hit = demoKnowledgeAnswers.find((a) => a.keywords.some((k) => q.includes(k)));
  if (hit) return { ...base, ...clone(hit.answer) };
  return {
    ...base,
    type: "NO_ANSWER",
    answer: "승인된 자료에서 질문과 관련된 근거를 찾지 못했습니다. 추측해서 답하지 않습니다. 담당 치료사에게 문의해 주세요.",
    citations: [],
  };
}

export const demoRepositories: Repositories = {
  source: "demo",
  patients: {
    list: () => ok(demoPatients),
    get: (id) => byId(demoPatients, id),
    listTherapists: () => ok(demoTherapists),
  },
  assessments: {
    listPosture: (patientId) => ok(demoPostureAssessments.filter((a) => a.patientId === patientId)),
    listAllPosture: () => ok(demoPostureAssessments),
    getPosture: (id) => byId(demoPostureAssessments, id),
  },
  motion: {
    listSessions: (patientId) => ok(demoMotionSessions.filter((s) => s.patientId === patientId)),
    getSession: (id) => byId(demoMotionSessions, id),
  },
  gait: {
    list: (patientId) => ok(patientId ? demoGaitAnalyses.filter((g) => g.patientId === patientId) : demoGaitAnalyses),
  },
  plans: {
    list: (filter) => ok(filter?.patientId ? demoRehabPlans.filter((p) => p.patientId === filter.patientId) : demoRehabPlans),
    get: (id) => byId(demoRehabPlans, id),
    listTemplates: () => ok(demoExerciseTemplates),
  },
  consultations: {
    list: () => ok(demoConsultations),
    get: (id) => byId(demoConsultations, id),
    listNotes: () => ok(demoTherapyNotes),
    getNote: (id) => byId(demoTherapyNotes, id),
    getNoteByConsultation: (cid) => ok(demoTherapyNotes.find((n) => n.consultationId === cid) ?? null),
  },
  reports: {
    list: (patientId) => ok(patientId ? demoReports.filter((r) => r.patientId === patientId) : demoReports),
    get: (id) => byId(demoReports, id),
  },
  schedules: {
    list: (filter) => ok(filter?.patientId ? demoSchedules.filter((s) => s.patientId === filter.patientId) : demoSchedules),
    feedback: (patientId) => ok(demoFeedback.filter((f) => f.patientId === patientId)),
    notifications: () => ok(demoNotifications),
  },
  knowledge: {
    documents: () => ok(demoKnowledgeDocuments),
    threads: () => ok(demoKnowledgeThreads),
    ask: async (question) => answerDemoQuestion(question),
  },
  admin: {
    organizations: () => ok(demoOrganizations),
    users: () => ok(demoAdminUsers),
    aiJobs: () => ok(demoAIJobs),
    models: () => ok(demoModels),
    auditLogs: () => ok(demoAuditLogs),
  },
};
