import { z } from "zod";
import { PASSWORD_POLICY } from "@remove/shared-types";

/**
 * 인증 폼 검증. 서버(NestJS DTO)와 같은 정책을 사용하지만 최종 판정은 서버가 한다.
 * 비밀번호: 15~128자, 문자 종류 조합 강제 없음, 앞뒤 공백을 제거하지 않음(NIST SP 800-63B 방식).
 */
const email = z.string().trim().min(1, "이메일을 입력하세요.").max(254, "이메일이 너무 깁니다.").pipe(z.email("이메일 형식이 올바르지 않습니다."));

export const passwordField = z
  .string()
  .refine((v) => Array.from(v).length >= PASSWORD_POLICY.minLength, `비밀번호는 ${PASSWORD_POLICY.minLength}자 이상이어야 합니다.`)
  .refine((v) => Array.from(v).length <= PASSWORD_POLICY.maxLength, `비밀번호는 ${PASSWORD_POLICY.maxLength}자 이하로 입력하세요.`)
  .refine((v) => new TextEncoder().encode(v).length <= PASSWORD_POLICY.maxBytes, "비밀번호가 너무 깁니다.");

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "비밀번호를 입력하세요.").max(512, "비밀번호가 너무 깁니다."),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** 공개 가입은 환자 계정만. 치료사는 기관 관리자의 초대로만 가입한다(역할 선택 필드 없음). */
export const registerSchema = z
  .object({
    name: z.string().trim().min(2, "이름을 2자 이상 입력하세요.").max(50, "이름은 50자 이하로 입력하세요."),
    email,
    password: passwordField,
    passwordConfirm: z.string().min(1, "비밀번호를 한 번 더 입력하세요."),
    agreeTerms: z.literal(true, { error: "이용 약관에 동의해야 가입할 수 있습니다." }),
    agreePrivacy: z.literal(true, { error: "개인정보 처리 안내에 동의해야 가입할 수 있습니다." }),
  })
  .refine((d) => d.password === d.passwordConfirm, { path: ["passwordConfirm"], message: "비밀번호가 일치하지 않습니다." });
export type RegisterInput = z.input<typeof registerSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "현재 비밀번호를 입력하세요."),
    newPassword: passwordField,
    newPasswordConfirm: z.string().min(1, "새 비밀번호를 한 번 더 입력하세요."),
  })
  .refine((d) => d.newPassword === d.newPasswordConfirm, { path: ["newPasswordConfirm"], message: "새 비밀번호가 일치하지 않습니다." })
  .refine((d) => d.newPassword !== d.currentPassword, { path: ["newPassword"], message: "현재 비밀번호와 다른 비밀번호를 입력하세요." });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const acceptInvitationSchema = z
  .object({
    name: z.string().trim().min(2, "이름을 2자 이상 입력하세요.").max(50, "이름은 50자 이하로 입력하세요."),
    password: passwordField,
    passwordConfirm: z.string().min(1, "비밀번호를 한 번 더 입력하세요."),
  })
  .refine((d) => d.password === d.passwordConfirm, { path: ["passwordConfirm"], message: "비밀번호가 일치하지 않습니다." });
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
