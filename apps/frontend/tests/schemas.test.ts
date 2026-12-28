import { describe, expect, it } from "vitest";
import { loginSchema, registerSchema } from "@/features/auth/schemas";
import { emptyItem, planSchema } from "@/features/rehabilitation/plan-schema";

const validRegister = {
  name: "가상 사용자",
  email: "user@example.test",
  password: "abc12345",
  passwordConfirm: "abc12345",
  role: "PATIENT",
  inviteCode: "AB12-CD34",
  agreeTerms: true,
  agreePrivacy: true,
  agreeSensitive: true,
};

describe("auth schemas", () => {
  it("로그인: 이메일 형식과 필수값을 검사한다", () => {
    expect(loginSchema.safeParse({ email: "x@example.test", password: "a", remember: false }).success).toBe(true);
    const bad = loginSchema.safeParse({ email: "not-an-email", password: "", remember: false });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(["email", "password"]));
  });

  it("회원가입: 정상 입력을 통과시킨다", () => {
    expect(registerSchema.safeParse(validRegister).success).toBe(true);
  });

  it("회원가입: ADMIN 역할은 선택할 수 없다", () => {
    expect(registerSchema.safeParse({ ...validRegister, role: "ADMIN" }).success).toBe(false);
  });

  it("회원가입: 비밀번호 불일치·정책 위반·필수 동의 누락을 거부한다", () => {
    const r = registerSchema.safeParse({ ...validRegister, password: "abcdefgh", passwordConfirm: "zzz", agreeSensitive: false });
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["password", "agreeSensitive"]));
  });

  it("회원가입: 비밀번호 확인 불일치는 passwordConfirm 오류로 표시된다", () => {
    const r = registerSchema.safeParse({ ...validRegister, passwordConfirm: "abc99999" });
    expect(r.error?.issues[0]?.path).toEqual(["passwordConfirm"]);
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
