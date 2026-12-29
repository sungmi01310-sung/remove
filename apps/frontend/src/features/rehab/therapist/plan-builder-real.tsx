"use client";

import type { ExerciseSummaryView, ExerciseTargetType, IsoWeekday, RehabPlanExerciseInput } from "@remove/shared-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/stores/toast-store";
import { formatMonthDay } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { MutationError, QueryState } from "../common";
import { BODY_REGION, CATEGORY, targetText, WEEKDAYS, weekdayLabel } from "../labels";
import { useOrg } from "../use-org";

interface Item extends Required<Pick<RehabPlanExerciseInput, "exerciseVersionId">> {
  key: string;
  title: string;
  category: string;
  targetType: ExerciseTargetType;
  targetSets: number | null;
  targetRepetitions: number | null;
  targetDurationSeconds: number | null;
  restDurationSeconds: number | null;
  scheduleDays: IsoWeekday[];
  therapistInstruction: string;
}

const STEPS = ["A. 기본 정보", "B. 운동 선택", "C. 운동 계획", "D. 검토 및 활성화"] as const;
const ALL: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
const num = (v: string) => (v === "" ? null : Number(v));

/** 화면 미리보기용 일정 날짜(서버가 같은 규칙으로 실제 일정을 생성) */
function previewDates(start: string, end: string, items: Item[], limit = 14): string[] {
  if (!start || !end || end < start || items.length === 0) return [];
  const days = new Set(items.flatMap((i) => i.scheduleDays));
  const out: string[] = [];
  for (let d = new Date(`${start}T00:00:00Z`); d <= new Date(`${end}T00:00:00Z`) && out.length < limit; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    if (days.has(w as IsoWeekday)) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/**
 * 재활 프로그램 작성(실제 API). 수치는 치료사 입력값이며 시스템이 의학적 적정값을 추천하지 않는다.
 * 작성 중 데이터는 메모리에만 두고 localStorage에 저장하지 않는다(새로고침·이탈 시 확인 창).
 */
export function PlanBuilderReal({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const router = useRouter();
  const qc = useQueryClient();
  const patient = useQuery({ queryKey: rk.patient(orgId, patientId), queryFn: () => rehabApi.patientClinical(patientId), retry: false });
  const goals = useQuery({ queryKey: rk.goals(orgId, patientId), queryFn: () => rehabApi.goals(patientId) });
  const templates = useQuery({ queryKey: rk.templates(orgId), queryFn: () => rehabApi.templates() });
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [goalIds, setGoalIds] = useState<string[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [done, setDone] = useState(false);
  const dirty = !done && (title !== "" || items.length > 0 || description !== "");

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const addExercise = (e: ExerciseSummaryView) => {
    if (!e.latestPublishedVersionId) return;
    setItems((xs) => [...xs, { key: `${e.latestPublishedVersionId}-${xs.length}-${Date.now()}`, exerciseVersionId: e.latestPublishedVersionId!, title: e.title, category: e.category, targetType: "REPETITION", targetSets: 2, targetRepetitions: 10, targetDurationSeconds: null, restDurationSeconds: 30, scheduleDays: [...ALL], therapistInstruction: "" }]);
  };
  const update = (key: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const move = (i: number, d: -1 | 1) => setItems((xs) => { const ys = [...xs]; const j = i + d; if (j < 0 || j >= ys.length) return xs; [ys[i], ys[j]] = [ys[j]!, ys[i]!]; return ys; });
  const applyTemplate = (id: string) => {
    const t = templates.data?.find((x) => x.id === id);
    if (!t) return;
    setTitle((v) => v || t.title);
    setItems(t.items.filter((i) => i.exerciseStatus !== "ARCHIVED").map((i, n) => ({ key: `${i.exerciseVersionId}-${n}-${Date.now()}`, exerciseVersionId: i.exerciseVersionId, title: i.title, category: "", targetType: i.targetType ?? "REPETITION", targetSets: i.targetSets ?? null, targetRepetitions: i.targetRepetitions ?? null, targetDurationSeconds: i.targetDurationSeconds ?? null, restDurationSeconds: i.restDurationSeconds ?? null, scheduleDays: (i.scheduleDays ?? ALL) as IsoWeekday[], therapistInstruction: i.therapistInstruction ?? "" })));
    if (t.defaultDurationDays && startDate) {
      const d = new Date(`${startDate}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + t.defaultDurationDays - 1);
      setEndDate(d.toISOString().slice(0, 10));
    }
    toast.info("템플릿 구성을 불러왔습니다", "환자에 맞게 검토·수정한 뒤 저장하세요. 자동 적용되지 않습니다.");
  };

  const save = useMutation({
    mutationFn: async (activate: boolean) => {
      const plan = await rehabApi.createPlan(patientId, {
        title: title.trim(),
        description: description.trim() || null,
        startDate: startDate || null,
        endDate: endDate || null,
        goalIds,
        exercises: items.map((i, n) => ({
          exerciseVersionId: i.exerciseVersionId,
          orderIndex: n,
          targetType: i.targetType,
          targetSets: i.targetSets,
          targetRepetitions: i.targetType === "REPETITION" ? i.targetRepetitions : null,
          targetDurationSeconds: i.targetType === "DURATION" ? i.targetDurationSeconds : null,
          restDurationSeconds: i.restDurationSeconds,
          scheduleDays: i.scheduleDays,
          therapistInstruction: i.therapistInstruction.trim() || null,
        })),
      });
      if (!activate) return { plan, activated: false, error: null as unknown };
      try {
        return { plan: await rehabApi.transitionPlan(plan.id, "activate", plan.revision), activated: true, error: null as unknown };
      } catch (error) {
        return { plan, activated: false, error };
      }
    },
    onSuccess: ({ plan, activated, error }) => {
      setDone(true);
      void qc.invalidateQueries({ queryKey: rk.plans(orgId, patientId) });
      void qc.invalidateQueries({ queryKey: rk.patient(orgId, patientId) });
      void qc.invalidateQueries({ queryKey: rk.dashboard(orgId) });
      if (error) toast.error("프로그램은 임시 저장되었지만 활성화하지 못했습니다", "상세 화면에서 조건을 확인한 뒤 다시 활성화하세요.");
      else toast.success(activated ? "프로그램을 활성화했습니다" : "임시 저장했습니다");
      router.push(`/therapist/plans/${plan.id}`);
    },
  });

  const canNext = [title.trim().length > 0 && (!startDate || !endDate || endDate >= startDate), items.length > 0, items.every((i) => i.scheduleDays.length > 0 && (i.targetType !== "REPETITION" || i.targetRepetitions) && (i.targetType !== "DURATION" || i.targetDurationSeconds)), true];
  const preview = useMemo(() => previewDates(startDate, endDate, items), [startDate, endDate, items]);

  return (
    <QueryState query={patient} loadingLabel="환자 정보 불러오는 중">
      {(p) => (
        <div className="flex flex-col gap-6" data-testid="plan-builder">
          <ol className="grid gap-2 sm:grid-cols-4" aria-label="작성 단계">
            {STEPS.map((s, i) => (
              <li key={s}>
                <button type="button" onClick={() => i <= step && setStep(i)} aria-current={i === step ? "step" : undefined} className={`w-full rounded-lg border px-3 py-2 text-left text-[13.5px] font-semibold ${i === step ? "border-primary bg-primary-50 text-primary" : i < step ? "border-line bg-surface text-navy" : "border-line bg-canvas text-ink-3"}`}>
                  {s}
                </button>
              </li>
            ))}
          </ol>
          <Alert tone="info" title={`${p.patientCode} ${p.displayName}님의 프로그램`}>목표·횟수·시간은 치료사가 직접 정하는 값입니다. 시스템은 질환에 맞는 운동이나 수치를 추천하지 않습니다.</Alert>

          {step === 0 && (
            <Panel title="기본 정보">
              <div className="grid gap-4 md:grid-cols-2">
                <Field id="pb-title" label="프로그램 제목" required className="md:col-span-2"><Input id="pb-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
                <Field id="pb-desc" label="설명" className="md:col-span-2"><Textarea id="pb-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></Field>
                <Field id="pb-start" label="시작일" hint="활성화 시 필수"><Input id="pb-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
                <Field id="pb-end" label="종료일" hint="최대 366일" error={startDate && endDate && endDate < startDate ? "종료일은 시작일 이후여야 합니다." : undefined}><Input id="pb-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
                <Field id="pb-template" label="템플릿 불러오기(선택)" hint="불러온 뒤 반드시 검토·수정하세요">
                  <Select id="pb-template" value="" onChange={(e) => e.target.value && applyTemplate(e.target.value)} options={[{ value: "", label: templates.data?.length ? "템플릿 선택" : "사용 가능한 템플릿 없음" }, ...(templates.data ?? []).map((t) => ({ value: t.id, label: t.title }))]} />
                </Field>
                <fieldset className="md:col-span-2">
                  <legend className="text-[14px] font-semibold text-navy">연결할 재활 목표</legend>
                  {goals.data?.length ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {goals.data.map((g) => (
                        <Checkbox key={g.id} id={`goal-${g.id}`} label={g.title} checked={goalIds.includes(g.id)} onChange={(e) => setGoalIds((xs) => (e.target.checked ? [...xs, g.id] : xs.filter((x) => x !== g.id)))} />
                      ))}
                    </div>
                  ) : <p className="mt-1 text-[13px] text-ink-3">등록된 재활 목표가 없습니다. 환자 상세의 재활 목표 탭에서 등록할 수 있습니다.</p>}
                </fieldset>
              </div>
            </Panel>
          )}

          {step === 1 && <ExercisePicker selected={items} onAdd={addExercise} />}

          {step === 2 && (
            <Panel title="운동 계획 설정" description="요일·세트·횟수(또는 시간)·휴식·안내사항을 입력하고 순서를 정합니다.">
              {items.length === 0 ? <p className="text-ink-3">선택한 운동이 없습니다.</p> : (
                <ol className="flex flex-col gap-4">
                  {items.map((it, i) => (
                    <li key={it.key} className="rounded-lg border border-line p-4" data-testid="plan-item">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-navy">{i + 1}. {it.title}</p>
                        <div className="flex gap-1">
                          <Button size="sm" variant="ghost" aria-label={`${it.title} 위로`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden className="size-4" /></Button>
                          <Button size="sm" variant="ghost" aria-label={`${it.title} 아래로`} disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown aria-hidden className="size-4" /></Button>
                          <Button size="sm" variant="ghost" aria-label={`${it.title} 제거`} onClick={() => setItems((xs) => xs.filter((x) => x.key !== it.key))}><Trash2 aria-hidden className="size-4" /></Button>
                        </div>
                      </div>
                      <fieldset className="mt-3">
                        <legend className="text-[13px] font-semibold text-ink-2">수행 요일</legend>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {WEEKDAYS.map((w, n) => {
                            const d = (n + 1) as IsoWeekday;
                            const on = it.scheduleDays.includes(d);
                            return (
                              <button key={w} type="button" aria-pressed={on} onClick={() => update(it.key, { scheduleDays: on ? it.scheduleDays.filter((x) => x !== d) : [...it.scheduleDays, d].sort() })} className={`h-9 w-9 rounded-md border text-[13px] font-semibold ${on ? "border-primary bg-primary text-white" : "border-line bg-surface text-ink-2"}`}>{w}</button>
                            );
                          })}
                        </div>
                      </fieldset>
                      <div className="mt-3 grid gap-3 sm:grid-cols-5">
                        <Field id={`tt-${it.key}`} label="목표 유형"><Select id={`tt-${it.key}`} value={it.targetType} onChange={(e) => update(it.key, { targetType: e.target.value as ExerciseTargetType })} options={[{ value: "REPETITION", label: "횟수" }, { value: "DURATION", label: "시간" }, { value: "MANUAL", label: "치료사 안내" }]} /></Field>
                        <Field id={`ts-${it.key}`} label="세트"><Input id={`ts-${it.key}`} type="number" min={1} max={50} value={it.targetSets ?? ""} onChange={(e) => update(it.key, { targetSets: num(e.target.value) })} /></Field>
                        {it.targetType === "REPETITION" ? <Field id={`tr-${it.key}`} label="횟수" required><Input id={`tr-${it.key}`} type="number" min={1} max={1000} value={it.targetRepetitions ?? ""} onChange={(e) => update(it.key, { targetRepetitions: num(e.target.value) })} /></Field> : null}
                        {it.targetType === "DURATION" ? <Field id={`td-${it.key}`} label="시간(초)" required><Input id={`td-${it.key}`} type="number" min={1} max={7200} value={it.targetDurationSeconds ?? ""} onChange={(e) => update(it.key, { targetDurationSeconds: num(e.target.value) })} /></Field> : null}
                        <Field id={`rs-${it.key}`} label="휴식(초)"><Input id={`rs-${it.key}`} type="number" min={0} max={3600} value={it.restDurationSeconds ?? ""} onChange={(e) => update(it.key, { restDurationSeconds: num(e.target.value) })} /></Field>
                      </div>
                      <Field id={`ti-${it.key}`} label="치료사 안내사항" className="mt-3"><Input id={`ti-${it.key}`} value={it.therapistInstruction} onChange={(e) => update(it.key, { therapistInstruction: e.target.value })} maxLength={1000} /></Field>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          )}

          {step === 3 && (
            <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
              <Panel title="최종 검토">
                <dl className="grid gap-2 text-[14px]">
                  <div className="flex gap-2"><dt className="w-24 text-ink-3">환자</dt><dd>{p.patientCode} {p.displayName}</dd></div>
                  <div className="flex gap-2"><dt className="w-24 text-ink-3">제목</dt><dd className="font-semibold text-navy">{title}</dd></div>
                  <div className="flex gap-2"><dt className="w-24 text-ink-3">기간</dt><dd>{startDate || "미정"} ~ {endDate || "미정"}</dd></div>
                  <div className="flex gap-2"><dt className="w-24 text-ink-3">목표</dt><dd>{goalIds.length}개 연결</dd></div>
                </dl>
                <ol className="mt-4 flex flex-col gap-2">
                  {items.map((it, i) => (
                    <li key={it.key} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line px-3 py-2 text-[14px]">
                      <span>{i + 1}. {it.title}</span>
                      <span className="text-ink-2">{targetText(it)} · {weekdayLabel(it.scheduleDays)}</span>
                    </li>
                  ))}
                </ol>
              </Panel>
              <Panel title="일정 미리보기" description="오늘 이전 날짜는 활성화 시 생성되지 않습니다(최대 14건 표시).">
                {preview.length ? (
                  <ul className="flex flex-wrap gap-2" data-testid="schedule-preview">
                    {preview.map((d) => <li key={d}><Badge tone="info">{formatMonthDay(d)}</Badge></li>)}
                  </ul>
                ) : <p className="text-[13px] text-ink-3">기간과 요일을 정하면 일정이 표시됩니다.</p>}
              </Panel>
            </div>
          )}

          <MutationError error={save.error} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => { if (!dirty || window.confirm("작성 중인 내용이 저장되지 않습니다. 나가시겠습니까?")) { setDone(true); router.push(`/therapist/patients/${patientId}`); } }}>취소</Button>
            <div className="flex flex-wrap gap-2">
              {step > 0 ? <Button variant="secondary" onClick={() => setStep((s) => s - 1)}>이전</Button> : null}
              {step < 3 ? <Button onClick={() => setStep((s) => s + 1)} disabled={!canNext[step]} data-testid="builder-next">다음</Button> : (
                <>
                  <Button variant="secondary" loading={save.isPending && save.variables === false} disabled={save.isPending || !title.trim()} onClick={() => save.mutate(false)}>임시 저장</Button>
                  <Button loading={save.isPending && save.variables === true} disabled={save.isPending || !startDate || !endDate || items.length === 0} onClick={() => save.mutate(true)} data-testid="builder-activate">프로그램 활성화</Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </QueryState>
  );
}

function ExercisePicker({ selected, onAdd }: { selected: Item[]; onAdd: (e: ExerciseSummaryView) => void }) {
  const { orgId } = useOrg();
  const [keyword, setKeyword] = useState("");
  const [q, setQ] = useState<{ keyword?: string; category?: string; bodyRegion?: string; page: number }>({ page: 1 });
  const list = useQuery({ queryKey: rk.exercises(orgId, { ...q, status: "PUBLISHED" }), queryFn: () => rehabApi.exercises({ ...q, status: "PUBLISHED", limit: 12 }), placeholderData: keepPreviousData });
  return (
    <Panel title="운동 항목 선택" description={`발행된 운동만 배정할 수 있습니다. 선택됨 ${selected.length}개`}>
      <form role="search" className="grid gap-3 md:grid-cols-[1fr_180px_180px]" onSubmit={(e) => { e.preventDefault(); setQ((x) => ({ ...x, keyword: keyword.trim() || undefined, page: 1 })); }}>
        <SearchInput label="운동 검색" placeholder="운동명·코드 (Enter)" value={keyword} onChange={(e) => setKeyword(e.target.value)} onClear={() => { setKeyword(""); setQ((x) => ({ ...x, keyword: undefined, page: 1 })); }} />
        <Select aria-label="카테고리" value={q.category ?? ""} onChange={(e) => setQ((x) => ({ ...x, category: e.target.value || undefined, page: 1 }))} options={[{ value: "", label: "전체 카테고리" }, ...["MOBILITY", "STRETCHING", "STRENGTHENING", "BALANCE", "GAIT", "POSTURE"].map((v) => ({ value: v, label: CATEGORY[v]! }))]} />
        <Select aria-label="신체 부위" value={q.bodyRegion ?? ""} onChange={(e) => setQ((x) => ({ ...x, bodyRegion: e.target.value || undefined, page: 1 }))} options={[{ value: "", label: "전체 부위" }, ...Object.entries(BODY_REGION).map(([value, label]) => ({ value, label }))]} />
      </form>
      <div className="mt-4">
        <QueryState query={list} isEmpty={(d) => d.items.length === 0} empty={{ title: "조건에 맞는 발행 운동이 없습니다" }}>
          {(d) => (
            <ul className="grid gap-2 md:grid-cols-2">
              {d.items.map((e) => {
                const count = selected.filter((s) => s.exerciseVersionId === e.latestPublishedVersionId).length;
                return (
                  <li key={e.id} className="flex items-center justify-between gap-2 rounded-lg border border-line p-3">
                    <div>
                      <p className="font-semibold text-navy">{e.title}</p>
                      <p className="text-[12.5px] text-ink-3">{CATEGORY[e.category]} · {BODY_REGION[e.bodyRegion]}{e.equipment ? ` · ${e.equipment}` : ""} · v{e.latestPublishedVersion}</p>
                    </div>
                    <Button size="sm" variant={count ? "secondary" : "primary"} leadingIcon={<Plus aria-hidden className="size-4" />} onClick={() => onAdd(e)} aria-label={`${e.title} 추가`}>{count ? `추가됨 ${count}` : "추가"}</Button>
                  </li>
                );
              })}
            </ul>
          )}
        </QueryState>
      </div>
    </Panel>
  );
}
