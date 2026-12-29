import { describe, expect, it } from "vitest";
import type { AnalysisJobView } from "@remove/shared-types";
import { isTerminal, pollInterval, sha256Hex } from "@/features/ai-pipeline/api";

const job = (status: AnalysisJobView["status"], ageMs: number): AnalysisJobView => ({
  id: "j",
  jobType: "PIPELINE_CHECK",
  status,
  progress: 0,
  attempts: 0,
  maxAttempts: 3,
  patientId: null,
  inputFileId: null,
  createdAt: new Date(Date.now() - ageMs).toISOString(),
  queuedAt: null,
  startedAt: null,
  finishedAt: null,
  cancelRequestedAt: null,
  cancelledAt: null,
  error: null,
  resultAvailable: false,
});

describe("AI 작업 폴링 (STEP 07)", () => {
  it("종료 상태(SUCCEEDED·FAILED·CANCELLED)에서는 폴링을 멈춘다", () => {
    for (const s of ["SUCCEEDED", "FAILED", "CANCELLED"] as const) {
      expect(isTerminal(s)).toBe(true);
      expect(pollInterval(job(s, 0))).toBe(false);
    }
  });

  it("진행 중에는 경과 시간에 따라 1초 → 2초 → 5초로 간격을 늘린다", () => {
    expect(pollInterval(job("PENDING", 1_000))).toBe(1000);
    expect(pollInterval(job("RUNNING", 30_000))).toBe(2000);
    expect(pollInterval(job("RETRYING", 120_000))).toBe(5000);
    expect(pollInterval(job("CANCEL_REQUESTED", 0))).toBe(1000);
    expect(pollInterval(undefined)).toBe(1000);
    expect(pollInterval(job("RUNNING", 0), true)).toBe(false);
  });

  it("업로드 전 SHA-256을 브라우저에서 계산한다", async () => {
    expect(await sha256Hex(new Blob(["abc"]))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
