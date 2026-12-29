import { describe, expect, it } from "vitest";
import { changePasswordSchema, loginSchema, registerSchema } from "@/features/auth/schemas";
import { emptyItem, planSchema } from "@/features/rehabilitation/plan-schema";

const validRegister = {
  name: "가상 사용자",
  email: "user@example.test",
  password: "correct horse battery",
  passwordConfirm: "correct horse battery",
  agreeTerms: true,
  agreePrivacy: true,
};

describe("auth schemas (STEP 05 정책과 동일)", () => {
  it("로그인: 이메일 형식과 필수값", () => {
    expect(loginSchema.safeParse({ email: "x@example.test", password: "a" }).success).toBe(true);
    const bad = loginSchema.safeParse({ email: "not-an-email", password: "" });
    expect(bad.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(["email", "password"]));
  });

  it("회원가입: 정상 입력 통과(역할·기관 필드 없음)", () => {
    const r = registerSchema.safeParse(validRegister);
    expect(r.success).toBe(true);
    expect(Object.keys(r.data!)).not.toContain("role");
  });

  it.each([
    ["14자", "a".repeat(14), false],
    ["15자", "a".repeat(15), true],
    ["한글 15자", "가".repeat(15), true],
    ["129자", "a".repeat(129), false],
    ["조합 강제 없음", "onlylowercaseletters", true],
  ])("비밀번호 %s → %s", (_n, pw, ok) => {
    expect(registerSchema.safeParse({ ...validRegister, password: pw, passwordConfirm: pw }).success).toBe(ok);
  });

  it("비밀번호 앞뒤 공백을 제거하지 않는다(확인 값과 공백까지 일치해야 함)", () => {
    const r = registerSchema.safeParse({ ...validRegister, password: " correct horse battery ", passwordConfirm: "correct horse battery" });
    expect(r.error?.issues[0]?.path).toEqual(["passwordConfirm"]);
  });

  it("필수 동의 누락 거부", () => {
    const r = registerSchema.safeParse({ ...validRegister, agreePrivacy: false });
    expect(r.error?.issues.map((i) => i.path.join("."))).toContain("agreePrivacy");
  });

  it("비밀번호 변경: 새 비밀번호는 현재와 달라야 하고 확인 값과 일치해야 한다", () => {
    expect(changePasswordSchema.safeParse({ currentPassword: "a", newPassword: "b".repeat(15), newPasswordConfirm: "b".repeat(15) }).success).toBe(true);
    expect(changePasswordSchema.safeParse({ currentPassword: "b".repeat(15), newPassword: "b".repeat(15), newPasswordConfirm: "b".repeat(15) }).success).toBe(false);
    expect(changePasswordSchema.safeParse({ currentPassword: "a", newPassword: "b".repeat(15), newPasswordConfirm: "c".repeat(15) }).success).toBe(false);
  });
});

const basePlan = { patientId: "p1", title: "계획", description: "", startDate: "2027-01-04", endDate: "2027-02-01", weekdays: [1], therapistNote: "", items: [{ ...emptyItem("t1"), targetSets: 3, targetRepetitions: 10 }] };

describe("plan schema", () => {
  it("정상 계획을 통과시킨다", () => {
    expect(planSchema.safeParse(basePlan).success).toBe(true);
  });

  it("종료일이 시작일보다 앞서면 endDate 오류", () => {
    const r = planSchema.safeParse({ ...basePlan, endDate: "2027-01-01" });
    expect(r.error?.issues.some((i) => i.path.join(".") === "endDate")).toBe(true);
  });

  it("음수·0 세트와 범위 밖 각도를 거부한다", () => {
    const r = planSchema.safeParse({ ...basePlan, items: [{ ...basePlan.items[0]!, targetSets: 0, targetAngle: 200 }] });
    const paths = r.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["items.0.targetSets", "items.0.targetAngle"]));
  });

  it("반복 운동은 목표 횟수, 유지 운동은 유지 시간이 필요하다", () => {
    const rep = planSchema.safeParse({ ...basePlan, items: [{ ...basePlan.items[0]!, targetRepetitions: null }] });
    expect(rep.error?.issues.some((i) => i.path.join(".") === "items.0.targetRepetitions")).toBe(true);
    const hold = planSchema.safeParse({ ...basePlan, items: [{ ...emptyItem("t4", "HOLD_DURATION"), targetDurationSeconds: null }] });
    expect(hold.error?.issues.some((i) => i.path.join(".") === "items.0.targetDurationSeconds")).toBe(true);
  });

  it("운동 항목이 없으면 거부한다", () => {
    expect(planSchema.safeParse({ ...basePlan, items: [] }).success).toBe(false);
  });
});
