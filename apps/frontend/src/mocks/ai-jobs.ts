import type { AIJobRecord } from "@/types/domain";
import { dayOffset, demoId } from "./constants";

/**
 * AI 작업 모니터링 시연 목록. 결과 본문·환자 정보는 포함하지 않는다(대상 ID만, docs/06).
 * 실패 작업은 실패 상태 그대로 보여 준다.
 */
const job = (n: number, jobType: AIJobRecord["jobType"], status: AIJobRecord["status"], progress: number, targetType: AIJobRecord["target"]["type"], targetN: number, minutesAgo: number, durationMs: number | null, error: AIJobRecord["error"] = null): AIJobRecord => {
  const created = new Date(new Date(dayOffset(0, "09:30")).getTime() - minutesAgo * 60_000).toISOString();
  const started = status === "QUEUED" ? null : new Date(new Date(created).getTime() + 4000).toISOString();
  return {
    id: demoId(15, n), jobType, status, progress,
    target: { type: targetType, id: demoId(16, targetN) } as AIJobRecord["target"],
    createdAt: created, startedAt: started,
    finishedAt: durationMs != null && started ? new Date(new Date(started).getTime() + durationMs).toISOString() : null,
    error, requestedBy: n % 3 === 0 ? "데모 치료사 A2" : "데모 치료사 A1", durationMs, modelVersion: null,
  };
};

export const demoAIJobs: AIJobRecord[] = [
  job(1, "POSTURE_ANALYSIS", "RUNNING", 0.6, "Assessment", 1, 1, null),
  job(2, "TRANSCRIPTION", "QUEUED", 0, "Consultation", 2, 2, null),
  job(3, "NOTE_GENERATION", "SUCCEEDED", 1, "Consultation", 3, 18, 21400),
  job(4, "TRANSCRIPTION", "FAILED", 0.35, "Consultation", 4, 42, 8200, { code: "AUDIO_DECODE_FAILED", retryable: true }),
  job(5, "MOTION_ANALYSIS", "SUCCEEDED", 1, "MotionSession", 5, 65, 3900),
  job(6, "GAIT_ANALYSIS", "FAILED", 0.8, "Assessment", 6, 130, 41200, { code: "INSUFFICIENT_VALID_FRAMES", retryable: false }),
  job(7, "REPORT_GENERATION", "CANCELLED", 0, "AIReport", 7, 190, null),
  job(8, "KNOWLEDGE_INDEXING", "SUCCEEDED", 1, "KnowledgeDocument", 8, 300, 95200),
  job(9, "POSTURE_ANALYSIS", "SUCCEEDED", 1, "Assessment", 9, 420, 2600),
  job(10, "MOTION_ANALYSIS", "QUEUED", 0, "MotionSession", 10, 3, null),
];
