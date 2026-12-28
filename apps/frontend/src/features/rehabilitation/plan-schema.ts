import { z } from "zod";
import type { ExerciseAnalysisType } from "@remove/shared-types";

/**
 * 재활 계획 입력 검증. 목표 횟수·세트·시간·기준 각도는 모두 치료사가 입력하며 AI가 처방하지 않는다.
 * 서버 최종 검증(STEP 06)은 DB CHECK 제약(docs/05)과 같은 범위를 사용한다.
 */
const optionalInt = (min: number, max: number, label: string) =>
  z.number({ error: `${label}는 숫자로 입력하세요.` }).int(`${label}는 정수로 입력하세요.`).min(min, `${label}는 ${min} 이상이어야 합니다.`).max(max, `${label}는 ${max} 이하로 입력하세요.`).nullable();

export const planItemSchema = z.object({
  exerciseTemplateId: z.string().min(1, "운동 항목을 선택하세요."),
  analysisType: z.enum(["REPETITION_COUNT", "HOLD_DURATION", "GAIT_SEQUENCE"]),
  targetSets: z.number({ error: "세트 수를 입력하세요." }).int("세트 수는 정수로 입력하세요.").min(1, "세트 수는 1 이상이어야 합니다.").max(10, "세트 수는 10 이하로 입력하세요."),
  targetRepetitions: optionalInt(1, 100, "목표 횟수"),
  targetDurationSeconds: optionalInt(1, 600, "유지 시간"),
  targetAngle: z.number({ error: "기준 각도는 숫자로 입력하세요." }).min(0, "기준 각도는 0° 이상이어야 합니다.").max(180, "기준 각도는 180° 이하로 입력하세요.").nullable(),
  therapistInstruction: z.string().max(200, "안내 사항은 200자 이하로 입력하세요."),
});

export const planSchema = z
  .object({
    patientId: z.string().min(1, "환자를 선택하세요."),
    title: z.string().trim().min(2, "계획 제목을 2자 이상 입력하세요.").max(60, "계획 제목은 60자 이하로 입력하세요."),
    description: z.string().max(500, "설명은 500자 이하로 입력하세요."),
    startDate: z.string().min(1, "시작일을 선택하세요."),
    endDate: z.string().min(1, "종료일을 선택하세요."),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1, "수행 요일을 하나 이상 선택하세요."),
    therapistNote: z.string().max(300, "안내 사항은 300자 이하로 입력하세요."),
    items: z.array(planItemSchema).min(1, "운동 항목을 하나 이상 추가하세요.").max(8, "운동 항목은 최대 8개입니다."),
  })
  .superRefine((d, ctx) => {
    if (d.startDate && d.endDate && d.endDate < d.startDate) {
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "종료일은 시작일과 같거나 이후여야 합니다." });
    }
    d.items.forEach((it, i) => {
      if (it.analysisType === "REPETITION_COUNT" && it.targetRepetitions == null) {
        ctx.addIssue({ code: "custom", path: ["items", i, "targetRepetitions"], message: "반복 운동은 목표 횟수가 필요합니다." });
      }
      if (it.analysisType === "HOLD_DURATION" && it.targetDurationSeconds == null) {
        ctx.addIssue({ code: "custom", path: ["items", i, "targetDurationSeconds"], message: "유지 운동은 유지 시간이 필요합니다." });
      }
    });
  });

export type PlanFormValues = z.infer<typeof planSchema>;
export type PlanItemValues = z.infer<typeof planItemSchema>;

export const emptyItem = (templateId = "", analysisType: ExerciseAnalysisType = "REPETITION_COUNT"): PlanItemValues => ({
  exerciseTemplateId: templateId,
  analysisType,
  targetSets: 3,
  targetRepetitions: analysisType === "REPETITION_COUNT" ? 10 : null,
  targetDurationSeconds: analysisType === "HOLD_DURATION" ? 20 : null,
  targetAngle: null,
  therapistInstruction: "",
});

/** number input → number | null (빈 값은 null, 0으로 바꾸지 않음) */
export const toNullableNumber = (v: unknown) => (v === "" || v == null ? null : Number(v));
