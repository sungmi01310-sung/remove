"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { toast } from "@/stores/toast-store";
import { formatDate } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { MutationError, QueryState } from "../common";
import { targetText, weekdayLabel } from "../labels";
import { useOrg } from "../use-org";

/** 프로그램 템플릿(치료사 편의용 운동 구성). 환자에게 자동 적용하지 않으며, 프로그램 작성 화면에서 불러와 검토 후 사용한다. */
export function TemplatesReal() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: rk.templates(orgId), queryFn: () => rehabApi.templates() });
  const refresh = () => void qc.invalidateQueries({ queryKey: rk.templates(orgId) });
  const dup = useMutation({ mutationFn: (id: string) => rehabApi.duplicateTemplate(id), onSuccess: () => { refresh(); toast.success("복제했습니다"); } });
  const archive = useMutation({ mutationFn: (id: string) => rehabApi.archiveTemplate(id), onSuccess: () => { refresh(); toast.success("보관했습니다"); } });
  return (
    <Panel title="프로그램 템플릿" description="자주 쓰는 운동 구성 초안입니다. 환자 프로그램에 복사되어 적용되므로 템플릿을 바꿔도 기존 프로그램은 바뀌지 않습니다.">
      <MutationError error={dup.error ?? archive.error} />
      <QueryState query={list} isEmpty={(d) => d.length === 0} empty={{ title: "템플릿이 없습니다", description: "API(POST /rehab-plan-templates)로 만들거나 기존 템플릿을 복제하세요." }}>
        {(rows) => (
          <ul className="grid gap-4 lg:grid-cols-2">
            {rows.map((t) => (
              <li key={t.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-navy">{t.title}</p>
                    <p className="text-[12.5px] text-ink-3">{t.createdBy.displayName} · 기본 {t.defaultDurationDays ?? "-"}일 · {formatDate(t.updatedAt)}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" loading={dup.isPending && dup.variables === t.id} onClick={() => dup.mutate(t.id)}>복제</Button>
                    {t.editable ? <Button size="sm" variant="ghost" loading={archive.isPending && archive.variables === t.id} onClick={() => archive.mutate(t.id)}>보관</Button> : null}
                  </div>
                </div>
                <ol className="mt-3 flex flex-col gap-1 text-[13.5px]">
                  {t.items.map((i) => (
                    <li key={i.orderIndex} className="flex justify-between gap-2"><span>{i.orderIndex + 1}. {i.title}{i.exerciseStatus === "ARCHIVED" ? " (보관된 운동)" : ""}</span><span className="text-ink-3">{targetText({ targetType: i.targetType ?? "MANUAL", targetSets: i.targetSets ?? null, targetRepetitions: i.targetRepetitions ?? null, targetDurationSeconds: i.targetDurationSeconds ?? null })} · {weekdayLabel(i.scheduleDays ?? [1, 2, 3, 4, 5, 6, 7])}</span></li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}
