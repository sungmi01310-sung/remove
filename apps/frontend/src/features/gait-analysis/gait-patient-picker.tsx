"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { rehabApi } from "@/features/rehab/api";
import { useOrg } from "@/features/rehab/use-org";

/** 치료사 보행 분석 진입: 담당 환자 목록(서버가 담당 관계로 거른 목록)에서 환자를 고른다. 결과 수치는 여기서 보여 주지 않는다. */
export function GaitPatientPicker() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: ["gait-patient-picker", orgId], queryFn: () => rehabApi.therapistPatients({ page: 1, limit: 50 }) });
  return (
    <Panel title="담당 환자 선택" description="보행을 기록·분석할 환자를 선택하세요. 환자 동의(카메라·AI 처리·좌표 저장)가 있어야 기록할 수 있습니다.">
      {q.isError ? <Alert tone="danger" title="담당 환자 목록을 불러오지 못했습니다." /> : null}
      {q.data && q.data.items.length === 0 ? <p className="text-sm text-ink-3">담당 환자가 없습니다.</p> : null}
      {q.data?.items.length ? (
        <ul className="divide-y divide-line" data-testid="gait-patient-picker">
          {q.data.items.map((p) => (
            <li key={p.patientId} className="flex items-center justify-between gap-3 py-2 text-[13px]">
              <span>
                {p.displayName} <span className="text-ink-3">({p.patientCode})</span>
              </span>
              <ButtonLink href={`/therapist/patients/${p.patientId}/analysis/gait`} size="sm" variant="secondary">
                보행 분석
              </ButtonLink>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}
