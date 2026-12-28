"use client";

import type { ReactNode } from "react";
import type { DependencyCheck } from "@remove/shared-types";
import { ApiError, type ApiClient } from "@/lib/api-client";
import { useDevStatus } from "./use-dev-status";

type Tone = "ok" | "error" | "pending" | "warn";

const toneStyles: Record<Tone, string> = {
  ok: "bg-[#E7F4EC] text-[#1E7F4F]",
  error: "bg-[#FBEAE9] text-[#C2342B]",
  warn: "bg-[#FDF1E4] text-[#B35C00]",
  pending: "bg-[#EEF1F5] text-[#4A5D75]",
};

function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-sm font-semibold ${toneStyles[tone]}`}>
      {children}
    </span>
  );
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return `${error.message} (${error.code})`;
  return "알 수 없는 오류";
}

const dependencyLabels: Record<DependencyCheck["name"], string> = {
  aiServer: "FastAPI AI Server",
  postgres: "PostgreSQL",
  redis: "Redis",
};

function Row({ label, status, detail }: { label: string; status: ReactNode; detail?: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-b border-[#DCE3EC] py-3 last:border-b-0">
      <span className="font-medium text-[#172B42]">{label}</span>
      <span className="justify-self-end" data-testid={`status-${label}`}>
        {status}
      </span>
      {detail ? <div className="col-span-2 text-sm text-[#4A5D75]">{detail}</div> : null}
    </div>
  );
}

export function DevStatusPanel({ client }: { client?: ApiClient }) {
  const { live, ready, ai, lastCheckedAt, isFetching, refetchAll } = useDevStatus(client);

  const backendStatus = live.isPending ? (
    <StatusPill tone="pending">확인 중</StatusPill>
  ) : live.isError ? (
    <StatusPill tone="error">연결 실패</StatusPill>
  ) : (
    <StatusPill tone="ok">정상</StatusPill>
  );

  const aiStatus = ai.isPending ? (
    <StatusPill tone="pending">확인 중</StatusPill>
  ) : ai.isError ? (
    <StatusPill tone="error">확인 불가</StatusPill>
  ) : ai.data.status === "connected" ? (
    <StatusPill tone="ok">연결됨</StatusPill>
  ) : (
    <StatusPill tone="error">사용 불가</StatusPill>
  );

  const readyStatus = ready.isPending ? (
    <StatusPill tone="pending">확인 중</StatusPill>
  ) : ready.isError ? (
    <StatusPill tone="error">확인 불가</StatusPill>
  ) : ready.data.status === "ready" ? (
    <StatusPill tone="ok">준비됨</StatusPill>
  ) : (
    <StatusPill tone="warn">준비 안 됨</StatusPill>
  );

  return (
    <section aria-labelledby="dev-status-title" className="w-full max-w-2xl rounded-lg border border-[#DCE3EC] bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="dev-status-title" className="text-lg font-semibold text-[#12243B]">
          서비스 연결 상태
        </h2>
        <button
          type="button"
          onClick={() => void refetchAll()}
          disabled={isFetching}
          className="rounded-md bg-[#1664E8] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0F4FBF] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isFetching ? "확인 중…" : "연결 상태 새로고침"}
        </button>
      </div>

      <div className="mt-4">
        <Row label="Frontend" status={<StatusPill tone="ok">정상</StatusPill>} detail="이 페이지가 렌더링되고 있습니다." />
        <Row
          label="Backend API"
          status={backendStatus}
          detail={
            live.isError
              ? errorText(live.error)
              : live.data
                ? `${live.data.service} v${live.data.version}`
                : undefined
          }
        />
        <Row
          label="FastAPI AI Server"
          status={aiStatus}
          detail={
            ai.isError
              ? `Backend를 통해 확인할 수 없습니다: ${errorText(ai.error)}`
              : ai.data?.status === "connected"
                ? `Backend → AI 서버 응답 ${ai.data.latencyMs}ms`
                : ai.data
                  ? "Backend가 AI 서버에 연결하지 못했습니다."
                  : undefined
          }
        />
        <Row
          label="Backend Readiness"
          status={readyStatus}
          detail={
            ready.isError ? (
              errorText(ready.error)
            ) : ready.data ? (
              <ul className="mt-1 space-y-1">
                {ready.data.checks.map((check) => (
                  <li key={check.name} className="flex justify-between gap-4">
                    <span>
                      {dependencyLabels[check.name]}
                      {check.required ? "" : " (선택)"}
                    </span>
                    <span className={check.status === "up" ? "text-[#1E7F4F]" : "text-[#C2342B]"}>
                      {check.status === "up" ? `up · ${check.latencyMs}ms` : `down${check.reason ? ` · ${check.reason}` : ""}`}
                    </span>
                  </li>
                ))}
                {ready.data.notChecked.length > 0 ? (
                  <li className="text-[#6B7C93]">미검사(선택 인프라): {ready.data.notChecked.join(", ")}</li>
                ) : null}
              </ul>
            ) : undefined
          }
        />
      </div>

      <p className="mt-4 text-sm text-[#4A5D75]" data-testid="last-checked">
        마지막 상태 확인: {lastCheckedAt > 0 ? new Date(lastCheckedAt).toLocaleString("ko-KR") : "—"}
      </p>
    </section>
  );
}
