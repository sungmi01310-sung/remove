"use client";

import { useSearchParams } from "next/navigation";
import type { ExerciseTemplateRecord, PatientRecord } from "@/types/domain";
import { PlanForm } from "./plan-form";

/** ?patient= 쿼리로 환자를 미리 선택한다(환자 상세 → 계획 등록) */
export function PlanFormWithQuery({ patients, templates }: { patients: PatientRecord[]; templates: ExerciseTemplateRecord[] }) {
  const params = useSearchParams();
  const pid = params.get("patient");
  return <PlanForm patients={patients} templates={templates} defaultPatientId={patients.some((p) => p.id === pid) ? pid! : undefined} />;
}
