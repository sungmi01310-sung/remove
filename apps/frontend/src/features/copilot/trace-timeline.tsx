import type { AgentTraceView } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { durationText, NODE_KIND, NODE_LABEL, NODE_STATE, toolLabel } from "./labels";

const clockFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const clock = (v: string) => clockFmt.format(new Date(v));
type Node = AgentTraceView["nodes"][number];
const DOT: Record<Node["state"], string> = {
  PENDING: "border-line-strong bg-surface",
  RUNNING: "border-primary bg-primary-50",
  COMPLETED: "border-success bg-success",
  FAILED: "border-danger bg-danger",
  SKIPPED: "border-line bg-canvas",
  WAITING_FOR_REVIEW: "border-warning bg-warning-50",
};

/**
 * 실행 타임라인. 서버에 남은 실행 기록만 그린다.
 * 실행하지 않은 단계는 '실행 안 함'으로 두고, 진행을 흉내 내는 애니메이션을 쓰지 않는다. 모델의 내부 추론은 기록하지 않는다.
 */
export function TraceTimeline({ trace }: { trace: AgentTraceView }) {
  const used = trace.nodes.filter((n) => n.state !== "SKIPPED");
  const skipped = trace.nodes.filter((n) => n.state === "SKIPPED");
  return (
    <div className="flex flex-col gap-4" data-testid="copilot-trace">
      <ol className="relative flex flex-col gap-3 border-l border-line pl-5">
        {used.map((n) => (
          <TraceNode key={n.name} node={n} />
        ))}
      </ol>
      {skipped.length ? (
        <p className="text-[13px] text-ink-2" data-testid="copilot-trace-skipped">
          실행하지 않은 단계: {skipped.map((n) => NODE_LABEL[n.name] ?? n.name).join(", ")}
        </p>
      ) : null}
      <p className="text-[13px] text-ink-2">서버가 처리한 순서와 시간입니다. 언어 모델의 내부 추론은 저장하거나 표시하지 않습니다.</p>
    </div>
  );
}

function TraceNode({ node: n }: { node: Node }) {
  const state = NODE_STATE[n.state];
  const first = n.executions[0];
  const last = n.executions.at(-1);
  const total = n.executions.reduce<number | null>((s, e) => (e.durationMs === null ? s : (s ?? 0) + e.durationMs), null);
  return (
    <li className="relative" data-testid={`trace-${n.name}`} data-state={n.state}>
      <span aria-hidden className={cn("absolute -left-[27px] top-1.5 size-3 rounded-full border-2", DOT[n.state])} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[14.5px] font-semibold text-navy">{NODE_LABEL[n.name] ?? n.name}</span>
        <Badge tone={state.tone}>{state.label}</Badge>
        <span className="text-[13px] text-ink-2">{NODE_KIND[n.kind]}</span>
      </div>
      {first ? (
        <p className="tabular text-[13px] text-ink-2">
          {[
            `${clock(first.startedAt)}${last?.endedAt ? ` ~ ${clock(last.endedAt)}` : ""}`,
            total === null ? null : durationText(total),
            n.executions.length > 1 ? `${n.executions.length}번 실행` : null,
            typeof last?.resultCount === "number" ? `결과 ${last.resultCount}개` : null,
            last?.errorCode ? `오류 ${last.errorCode}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
      {n.tools.length ? (
        <ul className="mt-1.5 flex flex-col gap-1">
          {n.tools.map((t, i) => (
            <li key={i} className="tabular flex flex-wrap items-center gap-x-2 text-[13px] text-ink">
              <span>{toolLabel(t.toolName)}</span>
              <span className="text-ink-2">
                {[t.resultCount === null ? null : `${t.resultCount}개`, durationText(t.durationMs), t.errorCode ? `오류 ${t.errorCode}` : null].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {n.llmCalls.map((c, i) => (
        <p key={i} className="tabular mt-1 text-[13px] text-ink-2">
          {[c.modelId ?? "모델 정보 없음", durationText(c.durationMs), c.inputTokens === null ? null : `입력 ${c.inputTokens.toLocaleString()} 토큰`, c.outputTokens === null ? null : `출력 ${c.outputTokens.toLocaleString()} 토큰`, c.promptVersion]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ))}
    </li>
  );
}
