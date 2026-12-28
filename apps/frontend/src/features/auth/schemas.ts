import { z } from "zod";

/**
 * 인증 폼 입력 검증 (프론트엔드 형식 검사만 수행).
 * 실제 인증·중복 검사·비밀번호 정책 최종 판정은 STEP 05 백엔드가 담당한다.
 */
export const loginSchema = z.object({
  email: z.string().trim().min(1, "이메일을 입력하세요.").pipe(z.email("이메일 형식이 올바르지 않습니다.")),
  password: z.string().min(1, "비밀번호를 입력하세요."),
  remember: z.boolean(),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** 일반 회원가입에서 선택 가능한 역할. ADMIN은 선택지에 존재하지 않는다. */
export const SIGNUP_ROLES = ["PATIENT", "THERAPIST"] as const;

export const registerSchema = z
  .object({
    name: z.string().trim().min(2, "이름을 2자 이상 입력하세요.").max(30, "이름은 30자 이하로 입력하세요."),
    email: z.string().trim().min(1, "이메일을 입력하세요.").pipe(z.email("이메일 형식이 올바르지 않습니다.")),
    password: z
      .string()
      .min(8, "비밀번호는 8자 이상이어야 합니다.")
      .max(64, "비밀번호는 64자 이하로 입력하세요.")
      .regex(/[A-Za-z]/, "영문자를 1자 이상 포함하세요.")
      .regex(/[0-9]/, "숫자를 1자 이상 포함하세요."),
    passwordConfirm: z.string().min(1, "비밀번호를 한 번 더 입력하세요."),
    role: z.enum(SIGNUP_ROLES, { error: "가입 구분을 선택하세요." }),
    inviteCode: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/, "초대 코드는 XXXX-XXXX 형식입니다."),
    agreeTerms: z.literal(true, { error: "이용 약관에 동의해야 가입할 수 있습니다." }),
    agreePrivacy: z.literal(true, { error: "개인정보 수집·이용에 동의해야 가입할 수 있습니다." }),
    agreeSensitive: z.literal(true, { error: "움직임 데이터 처리에 동의해야 가입할 수 있습니다." }),
  })
  .refine((d) => d.password === d.passwordConfirm, { path: ["passwordConfirm"], message: "비밀번호가 일치하지 않습니다." });

export type RegisterInput = z.input<typeof registerSchema>;
