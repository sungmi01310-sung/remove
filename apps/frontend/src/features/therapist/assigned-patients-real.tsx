"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { authKeys, careApi } from "@/features/auth/api/auth.api";
import { formatDate } from "@/utils/format";

/** 실제 DB의 내 담당 환자(활성 CareAssignment) — 서버 PatientAccessPolicy와 같은 기준 */
export function AssignedPatientsReal() {
  const q = useQuery({ queryKey: authKeys.assigned, queryFn: careApi.assignedPatients });
  return (
    <Panel title="내 담당 환자 (실제 데이터)" description="활성 담당 관계가 있는 환자만 표시됩니다. 아래 표는 STEP 06 연결 전 시연 데이터입니다." className="mb-6">
      {q.isPending ? <Skeleton className="h-20 w-full" /> : q.isError ? <Alert tone="danger">담당 환자를 불러오지 못했습니다.</Alert> : q.data.length === 0 ? (
        <p className="text-sm text-ink-2">담당 환자가 없습니다.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="assigned-patients">
          {q.data.map((p) => (
            <li key={p.id} className="rounded-md border border-line px-4 py-3">
              <p className="font-semibold text-ink">{p.displayName}</p>
              <p className="text-[12.5px] text-ink-2"><span className="font-mono">{p.patientCode}</span> · 담당 시작 {formatDate(p.assignedAt)}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
