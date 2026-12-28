import { describe, expect, it } from "vitest";
import { angleAt as jointAngle, standingFront } from "@/lib/pose";
import { countRepetitions, toServerStatus } from "@/features/motion/view-model";
import { syntheticAngleSeries } from "@/mocks/motion-sessions";
import { answerDemoQuestion, demoRepositories } from "@/repositories/demo";
import { formatDelta, formatMetric } from "@/utils/format";
import { MOTION_SESSION_STATUSES } from "@remove/shared-types";

describe("motion view model", () => {
  it("가상 시계열에서 목표 도달 후 복귀한 횟수를 센다", () => {
    const s = syntheticAngleSeries({ seed: 1, reps: 6, start: 160, target: 60, repMs: 2200 });
    // 가상 반복은 깊이(85~100%)가 달라 목표에 못 미칠 수 있으므로 넓은 히스테리시스로 전체 횟수를 확인한다
    expect(countRepetitions(s, Infinity, { startAngle: 160, targetAngle: 60, hysteresis: 20 })).toBe(6);
    // 좁은 기준에서는 목표에 못 미친 반복을 세지 않는다(과대 계수 금지)
    expect(countRepetitions(s, Infinity, { startAngle: 160, targetAngle: 60, hysteresis: 2 })).toBeLessThanOrEqual(6);
    expect(countRepetitions(s, 0, { startAngle: 160, targetAngle: 60, hysteresis: 10 })).toBe(0);
  });

  it("인식 실패(null) 구간은 횟수에 포함하지 않는다", () => {
    const s = syntheticAngleSeries({ seed: 2, reps: 6, start: 160, target: 60, repMs: 2200, restMs: 500, dropout: [0, 100_000] });
    expect(countRepetitions(s, Infinity, { startAngle: 160, targetAngle: 60, hysteresis: 10 })).toBe(0);
  });

  it("PAUSED는 화면 상태이며 서버 상태는 IN_PROGRESS로 유지된다", () => {
    expect(toServerStatus("PAUSED")).toBe("IN_PROGRESS");
    expect(MOTION_SESSION_STATUSES).not.toContain("PAUSED");
  });
});

describe("pose geometry", () => {
  it("33개 랜드마크를 만들고 기립 자세 무릎 각도는 거의 펴져 있다", () => {
    const lm = standingFront();
    expect(lm).toHaveLength(33);
    const m = new Map(lm.map((l) => [l.index, l]));
    expect(jointAngle(m.get(23)!, m.get(25)!, m.get(27)!)).toBeGreaterThan(170);
  });
});

describe("knowledge demo answers", () => {
  it("진단·처방 요청은 BLOCKED", () => {
    expect(answerDemoQuestion("제 어깨가 무슨 병인가요?").type).toBe("BLOCKED");
    expect(answerDemoQuestion("약을 추천해 줘").type).toBe("BLOCKED");
  });
  it("근거가 있으면 출처와 함께 GROUNDED, 없으면 NO_ANSWER", () => {
    const g = answerDemoQuestion("카메라를 어디에 두나요?");
    expect(g.type).toBe("GROUNDED");
    expect(g.citations.length).toBeGreaterThan(0);
    expect(g.citations[0]).toMatchObject({ page: expect.any(Number), documentVersion: expect.any(String) });
    expect(answerDemoQuestion("주차장은 어디에 있나요?").type).toBe("NO_ANSWER");
  });
});

describe("demo repositories (데이터 정책)", () => {
  it("모델은 모두 미평가 상태이며 정확도 수치를 갖지 않는다", async () => {
    const models = await demoRepositories.admin.models();
    expect(models.every((m) => m.evaluationCount === 0)).toBe(true);
    expect(JSON.stringify(models)).not.toMatch(/accuracy|정확도\s*\d/i);
  });
  it("이메일은 예약 도메인(example.test)만 사용한다", async () => {
    const users = await demoRepositories.admin.users();
    expect(users.every((u) => u.email.endsWith("@example.test"))).toBe(true);
  });
  it("측정·세션·보행·상담·리포트 레코드는 모두 synthetic 표식이 있다", async () => {
    const r = demoRepositories;
    const all = [...(await r.assessments.listAllPosture()), ...(await r.gait.list()), ...(await r.consultations.list()), ...(await r.reports.list()), ...(await r.consultations.listNotes())];
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((x) => x.origin.synthetic === true)).toBe(true);
  });
  it("반환 값은 복사본이라 화면에서 수정해도 원본이 바뀌지 않는다", async () => {
    const a = await demoRepositories.patients.list();
    a[0]!.displayName = "변경";
    expect((await demoRepositories.patients.list())[0]!.displayName).not.toBe("변경");
  });
  it("실패한 AI 작업은 오류 코드와 함께 FAILED로 남아 있다", async () => {
    const jobs = await demoRepositories.admin.aiJobs();
    const failed = jobs.filter((j) => j.status === "FAILED");
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((j) => j.error?.code)).toBe(true);
  });
});

describe("format", () => {
  it("측정 불가 값을 0으로 바꾸지 않는다", () => {
    expect(formatMetric(null, "deg")).toBe("측정 불가");
    expect(formatMetric(1.25, "deg")).toBe("1.3°");
    expect(formatMetric(0.93, "ratio")).toBe("93%");
  });
  it("차이는 부호 있는 수치로 표시한다", () => {
    expect(formatDelta(-1.5, "deg")).toBe("−1.5°");
    expect(formatDelta(4.5, "deg")).toBe("+4.5°");
    expect(formatDelta(null, "deg")).toBe("비교 불가");
  });
});
