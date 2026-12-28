"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { describedBy, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";
import { DEMO_THERAPIST } from "@/mocks/therapists";
import { useDemoPlanStore } from "@/stores/demo-plan-store";
import { toast } from "@/stores/toast-store";
import type { ExerciseTemplateRecord, PatientRecord, RehabPlanRecord } from "@/types/domain";
import { emptyItem, planSchema, toNullableNumber, type PlanFormValues } from "./plan-schema";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export interface PlanFormProps {
  patients: PatientRecord[];
  templates: ExerciseTemplateRecord[];
  initial?: RehabPlanRecord;
  defaultPatientId?: string;
}

export function PlanForm({ patients, templates, initial, defaultPatientId }: PlanFormProps) {
  const router = useRouter();
  const upsert = useDemoPlanStore((s) => s.upsert);
  const [confirmActivate, setConfirmActivate] = useState<PlanFormValues | null>(null);
  const tpl = (id: string) => templates.find((t) => t.id === id);

  const form = useForm<PlanFormValues>({
    resolver: zodResolver(planSchema),
    mode: "onTouched",
    defaultValues: initial
      ? {
          patientId: initial.patientId,
          title: initial.title,
          description: initial.description ?? "",
          startDate: initial.startDate ?? "",
          endDate: initial.endDate ?? "",
          weekdays: initial.weekdays,
          therapistNote: initial.therapistNote ?? "",
          items: [...initial.items].sort((a, b) => a.sortOrder - b.sortOrder).map((it) => ({
            exerciseTemplateId: it.exerciseTemplateId,
            analysisType: tpl(it.exerciseTemplateId)?.analysisType ?? "REPETITION_COUNT",
            targetSets: it.targetSets ?? 1,
            targetRepetitions: it.targetRepetitions,
            targetDurationSeconds: it.targetDurationSeconds,
            targetAngle: it.analysisConfigSnapshot.targetAngle ?? null,
            therapistInstruction: it.therapistInstruction ?? "",
          })),
        }
      : { patientId: defaultPatientId ?? "", title: "", description: "", startDate: "2027-01-04", endDate: "2027-02-14", weekdays: [1, 3, 5], therapistNote: "", items: [emptyItem()] },
  });
  const { register, control, handleSubmit, formState, setValue } = form;
  const { errors } = formState;
  const { fields, append, remove, move } = useFieldArray({ control, name: "items" });
  const items = useWatch({ control, name: "items" });
  const weekdays = useWatch({ control, name: "weekdays" });

  const toRecord = (v: PlanFormValues, status: "DRAFT" | "ACTIVE"): RehabPlanRecord => {
    const patient = patients.find((p) => p.id === v.patientId)!;
    return {
      id: initial?.id ?? `demo-plan-${v.title}-${v.patientId}`.slice(0, 64),
      patientId: v.patientId,
      therapistId: DEMO_THERAPIST.id,
      parentPlanId: initial?.status === "ACTIVE" ? initial.id : null,
      title: v.title,
      description: v.description || null,
      status,
      startDate: v.startDate,
      endDate: v.endDate,
      version: initial ? initial.version + (initial.status === "ACTIVE" ? 1 : 0) : 1,
      items: v.items.map((it, i) => {
        const t = tpl(it.exerciseTemplateId)!;
        return {
          id: `demo-item-${i + 1}`,
          exerciseTemplateId: it.exerciseTemplateId,
          sortOrder: i + 1,
          targetRepetitions: it.targetRepetitions,
          targetSets: it.targetSets,
          targetDurationSeconds: it.targetDurationSeconds,
          therapistInstruction: it.therapistInstruction || null,
          analysisConfigSnapshot: { ...t.analysisConfig, ...(it.targetAngle != null ? { targetAngle: it.targetAngle } : {}) },
        };
      }),
      updatedAt: "2026-12-28T00:30:00.000Z",
      patientCode: patient.patientCode,
      patientName: patient.displayName,
      therapistName: DEMO_THERAPIST.displayName,
      weekdays: v.weekdays,
      therapistNote: v.therapistNote || null,
    };
  };

  const saveDraft = handleSubmit((v) => {
    upsert(toRecord(v, "DRAFT"));
    toast.success("임시 저장되었습니다 (시연)", "이 브라우저 탭의 시연 상태에만 남고 서버에는 저장되지 않습니다.");
    router.push("/therapist/plans");
  });
  const requestActivate = handleSubmit((v) => setConfirmActivate(v));

  return (
    <form noValidate onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-6">
      {Object.keys(errors).length > 0 ? (
        <Alert tone="danger" live title="입력 내용을 확인하세요">
          표시된 항목을 수정한 뒤 다시 시도하세요.
          {errors.items?.root?.message || errors.items?.message ? <p>{errors.items?.root?.message ?? errors.items?.message}</p> : null}
        </Alert>
      ) : null}

      <section aria-labelledby="plan-basic" className="rounded-lg border border-line bg-surface p-5">
        <h2 id="plan-basic" className="text-[16px] font-bold text-navy">기본 정보</h2>
        <div className="mt-4 grid gap-5 md:grid-cols-2">
          <Field id="patientId" label="환자" required error={errors.patientId?.message}>
            <Select id="patientId" placeholder="환자를 선택하세요" invalid={!!errors.patientId} disabled={!!initial} options={patients.map((p) => ({ value: p.id, label: `${p.patientCode} · ${p.displayName}` }))} aria-describedby={describedBy("patientId", { error: errors.patientId })} {...register("patientId")} />
          </Field>
          <Field id="title" label="계획 제목" required error={errors.title?.message}>
            <Input id="title" invalid={!!errors.title} placeholder="예: 상지 가동 범위 회복 프로그램 2단계" aria-describedby={describedBy("title", { error: errors.title })} {...register("title")} />
          </Field>
          <Field id="description" label="계획 설명" error={errors.description?.message} className="md:col-span-2">
            <Textarea id="description" rows={3} invalid={!!errors.description} aria-describedby={describedBy("description", { error: errors.description })} {...register("description")} />
          </Field>
          <Field id="startDate" label="시작일" required error={errors.startDate?.message}>
            <DatePicker id="startDate" invalid={!!errors.startDate} aria-describedby={describedBy("startDate", { error: errors.startDate })} {...register("startDate", { deps: ["endDate"] })} />
          </Field>
          <Field id="endDate" label="종료일" required error={errors.endDate?.message}>
            <DatePicker id="endDate" invalid={!!errors.endDate} aria-describedby={describedBy("endDate", { error: errors.endDate })} {...register("endDate")} />
          </Field>
        </div>
        <fieldset className="mt-5">
          <legend className="text-sm font-semibold text-ink">수행 요일 <span className="text-danger" aria-hidden>*</span></legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {WEEKDAYS.map((d, i) => {
              const on = weekdays?.includes(i);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setValue("weekdays", on ? weekdays.filter((w) => w !== i) : [...(weekdays ?? []), i].sort(), { shouldValidate: true })}
                  className={cn("inline-flex size-11 items-center justify-center rounded-md border text-[15px] font-semibold", on ? "border-navy bg-navy text-white" : "border-line-strong bg-surface text-ink hover:border-primary")}
                >
                  {d}
                </button>
              );
            })}
          </div>
          {errors.weekdays?.message ? <p role="alert" className="mt-1.5 text-[13px] font-medium text-danger">⚠ {errors.weekdays.message}</p> : null}
        </fieldset>
      </section>

      <section aria-labelledby="plan-items" className="rounded-lg border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="plan-items" className="text-[16px] font-bold text-navy">운동 항목</h2>
            <p className="text-[13px] text-ink-2">목표 값은 치료사가 직접 입력합니다. 순서는 위·아래 버튼으로 바꿉니다.</p>
          </div>
          <Button variant="secondary" size="sm" leadingIcon={<Plus aria-hidden className="size-4" />} disabled={fields.length >= 8} onClick={() => append(emptyItem())}>
            운동 추가
          </Button>
        </div>
        <ol className="mt-4 flex flex-col gap-4">
          {fields.map((f, i) => {
            const item = items?.[i];
            const t = item ? tpl(item.exerciseTemplateId) : undefined;
            const e = errors.items?.[i];
            const id = (k: string) => `items-${i}-${k}`;
            return (
              <li key={f.id} className="rounded-lg border border-line bg-canvas p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular inline-flex size-7 items-center justify-center rounded-sm bg-navy text-sm font-bold text-white">{i + 1}</span>
                  <p className="flex-1 text-[15px] font-semibold text-ink">{t?.name ?? "운동 선택 전"}</p>
                  <Button size="sm" variant="ghost" aria-label={`${i + 1}번 운동 위로 이동`} disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp aria-hidden className="size-4" /></Button>
                  <Button size="sm" variant="ghost" aria-label={`${i + 1}번 운동 아래로 이동`} disabled={i === fields.length - 1} onClick={() => move(i, i + 1)}><ArrowDown aria-hidden className="size-4" /></Button>
                  <Button size="sm" variant="ghost" className="text-danger" aria-label={`${i + 1}번 운동 삭제`} disabled={fields.length === 1} onClick={() => remove(i)}><Trash2 aria-hidden className="size-4" /></Button>
                </div>
                <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <Field id={id("tpl")} label="운동 항목" required error={e?.exerciseTemplateId?.message} className="md:col-span-2 xl:col-span-4">
                    <Select
                      id={id("tpl")}
                      placeholder="운동을 선택하세요"
                      invalid={!!e?.exerciseTemplateId}
                      options={templates.filter((x) => x.isActive).map((x) => ({ value: x.id, label: `${x.name} (${x.analysisType === "HOLD_DURATION" ? "유지 시간" : x.analysisType === "GAIT_SEQUENCE" ? "보행 촬영" : "반복 횟수"})` }))}
                      {...register(`items.${i}.exerciseTemplateId`, {
                        onChange: (ev: React.ChangeEvent<HTMLSelectElement>) => {
                          const nt = tpl(ev.target.value);
                          if (nt) {
                            setValue(`items.${i}.analysisType`, nt.analysisType);
                            if (nt.analysisType === "HOLD_DURATION") {
                              setValue(`items.${i}.targetRepetitions`, null);
                              setValue(`items.${i}.targetDurationSeconds`, 20);
                            }
                            if (nt.analysisType === "REPETITION_COUNT") {
                              setValue(`items.${i}.targetDurationSeconds`, null);
                              setValue(`items.${i}.targetRepetitions`, 10);
                            }
                          }
                        },
                      })}
                    />
                  </Field>
                  <Field id={id("sets")} label="세트" required error={e?.targetSets?.message}>
                    <Input id={id("sets")} type="number" inputMode="numeric" min={1} max={10} unit="세트" invalid={!!e?.targetSets} {...register(`items.${i}.targetSets`, { valueAsNumber: true })} />
                  </Field>
                  <Field id={id("reps")} label="목표 횟수" required={item?.analysisType === "REPETITION_COUNT"} error={e?.targetRepetitions?.message}>
                    <Input id={id("reps")} type="number" inputMode="numeric" min={1} max={100} unit="회" disabled={item?.analysisType !== "REPETITION_COUNT"} invalid={!!e?.targetRepetitions} {...register(`items.${i}.targetRepetitions`, { setValueAs: toNullableNumber })} />
                  </Field>
                  <Field id={id("dur")} label="유지 시간" required={item?.analysisType === "HOLD_DURATION"} error={e?.targetDurationSeconds?.message}>
                    <Input id={id("dur")} type="number" inputMode="numeric" min={1} max={600} unit="초" disabled={item?.analysisType !== "HOLD_DURATION"} invalid={!!e?.targetDurationSeconds} {...register(`items.${i}.targetDurationSeconds`, { setValueAs: toNullableNumber })} />
                  </Field>
                  <Field id={id("angle")} label="기준 각도 (선택)" error={e?.targetAngle?.message} hint={t?.analysisConfig.targetAngle != null ? `템플릿 기본 ${t.analysisConfig.targetAngle}°` : "치료사 입력"}>
                    <Input id={id("angle")} type="number" inputMode="decimal" min={0} max={180} step="0.5" unit="°" invalid={!!e?.targetAngle} {...register(`items.${i}.targetAngle`, { setValueAs: toNullableNumber })} />
                  </Field>
                  <Field id={id("ins")} label="치료사 안내 사항" error={e?.therapistInstruction?.message} className="md:col-span-2 xl:col-span-4">
                    <Input id={id("ins")} placeholder="예: 통증이 느껴지면 각도를 줄이세요" invalid={!!e?.therapistInstruction} {...register(`items.${i}.therapistInstruction`)} />
                  </Field>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="plan-note" className="rounded-lg border border-line bg-surface p-5">
        <Field id="therapistNote" label="환자에게 보일 전체 안내" error={errors.therapistNote?.message} hint="예: 주 5회, 저녁 식사 후 진행을 권장합니다.">
          <Textarea id="therapistNote" rows={3} invalid={!!errors.therapistNote} aria-describedby={describedBy("therapistNote", { error: errors.therapistNote, hint: true })} {...register("therapistNote")} />
        </Field>
      </section>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur md:mx-0 md:rounded-lg md:border">
        <p className="mr-auto text-[13px] text-ink-2">시연 모드: 서버에 저장되지 않습니다 (STEP 06 연결 예정)</p>
        <Button variant="secondary" onClick={() => void saveDraft()}>임시 저장</Button>
        <Button onClick={() => void requestActivate()}>활성화</Button>
      </div>

      <Dialog
        open={!!confirmActivate}
        onClose={() => setConfirmActivate(null)}
        title="계획을 활성화할까요?"
        description="활성화하면 환자 화면의 오늘의 운동에 표시됩니다. (시연)"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmActivate(null)}>취소</Button>
            <Button
              onClick={() => {
                if (!confirmActivate) return;
                upsert(toRecord(confirmActivate, "ACTIVE"));
                setConfirmActivate(null);
                toast.success("계획이 활성화되었습니다 (시연)", "새로고침하면 시연 상태가 초기화됩니다.");
                router.push("/therapist/plans");
              }}
            >
              활성화
            </Button>
          </>
        }
      >
        {initial?.status === "ACTIVE" ? <p className="text-sm text-ink">진행 중인 계획을 수정하면 새 버전(v{initial.version + 1})이 만들어지고 이전 버전은 &apos;이전 버전&apos;으로 보관됩니다.</p> : <p className="text-sm text-ink">같은 환자의 기존 진행 중 계획이 있다면 실제 서비스에서는 종료 여부를 함께 확인합니다.</p>}
      </Dialog>
    </form>
  );
}
