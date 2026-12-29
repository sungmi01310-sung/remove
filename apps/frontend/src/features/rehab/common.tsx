"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";

/**
 * 조회 상태 구분: 로딩 / 오류(권한 없음·없음·네트워크 구분) / 빈 데이터 / 정상.
 * API 실패 시 Mock 데이터로 대체하지 않는다.
 */
export function QueryState<T>({
  query,
  isEmpty,
  empty,
  loadingLabel = "불러오는 중",
  children,
}: {
  query: UseQueryResult<T>;
  isEmpty?: (d: T) => boolean;
  empty?: { title: string; description?: ReactNode; action?: ReactNode };
  loadingLabel?: string;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Skeleton className="h-40 w-full" label={loadingLabel} />;
  if (query.isError) return <QueryError error={query.error} onRetry={() => void query.refetch()} />;
  if (isEmpty?.(query.data) && empty) return <EmptyState title={empty.title} description={empty.description} action={empty.action} />;
  return <>{children(query.data)}</>;
}

export function QueryError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  if (e?.status === 404) return <ErrorState title="접근할 수 없는 정보입니다" description="존재하지 않거나 담당·소속 범위 밖의 정보입니다." code={e.code} />;
  if (e?.status === 403) return <ErrorState title="권한이 없습니다" description="현재 역할로는 이 정보를 볼 수 없습니다." code={e.code} />;
  return (
    <ErrorState
      title={e?.code === "NETWORK_ERROR" ? "서버에 연결할 수 없습니다" : "정보를 불러오지 못했습니다"}
      description={e?.message ?? "잠시 후 다시 시도해주세요."}
      code={e?.requestId ? `요청 ID ${e.requestId}` : undefined}
      action={onRetry ? <Button size="sm" variant="secondary" leadingIcon={<RefreshCw aria-hidden className="size-4" />} onClick={onRetry}>다시 시도</Button> : undefined}
    />
  );
}

const CONFLICT_CODES = new Set(["RESOURCE_CONFLICT", "REHAB_PLAN_VERSION_CONFLICT"]);

/** 변경 실패 안내. 409(동시 수정)는 최신 정보 다시 불러오기를 안내한다. */
export function MutationError({ error, onReload }: { error: unknown; onReload?: () => void }) {
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  if (e && CONFLICT_CODES.has(e.code)) {
    return (
      <Alert tone="warning" live title="다른 사용자가 먼저 변경했습니다" action={onReload ? <Button size="sm" variant="secondary" onClick={onReload}>최신 내용 불러오기</Button> : undefined}>
        최신 내용을 확인한 뒤 다시 저장해주세요. 입력하던 내용은 저장되지 않았습니다.
      </Alert>
    );
  }
  return (
    <Alert tone="danger" live title={e?.message ?? "요청을 처리하지 못했습니다."}>
      {e?.details.length ? (
        <ul className="list-disc pl-5 text-[13px]">
          {e.details.map((d, i) => (
            <li key={i}>{detailText(d)}</li>
          ))}
        </ul>
      ) : null}
    </Alert>
  );
}

const DETAIL: Record<string, string> = {
  "startDate:required": "시작일을 입력해주세요.",
  "endDate:required": "종료일을 입력해주세요.",
  "endDate:past": "종료일이 오늘 이전입니다.",
  "endDate:beforeStart": "종료일이 시작일보다 빠릅니다.",
  "exercises:empty": "운동 항목을 하나 이상 추가해주세요.",
  "scheduleDays:noScheduleInPeriod": "선택한 요일에 해당하는 날짜가 기간 안에 없습니다.",
  "status:activePlanExists": "이 환자에게 이미 진행 중인 프로그램이 있습니다.",
  "status:openPlanExists": "진행 중인 재활 프로그램이 있습니다.",
};
function detailText(d: { field: string; reason: string }) {
  return DETAIL[`${d.field}:${d.reason}`] ?? (d.reason.startsWith("unavailable") ? "보관되었거나 발행되지 않은 운동이 포함되어 있습니다." : `${d.field}: ${d.reason}`);
}

/** 화면 상단 '실제 데이터' 표기와 의료 해석 금지 안내 */
export function ClinicalDisclaimer({ children }: { children?: ReactNode }) {
  return <p className="text-[12.5px] text-ink-3">{children ?? "운동 이행률은 기록된 일정 수행 비율이며 의학적 회복률이나 치료 효과를 의미하지 않습니다."}</p>;
}
