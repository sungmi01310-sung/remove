import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";

export interface ModelVersionEntry {
  component: string;
  name: string;
  version: string;
  kind: "MODEL" | "ALGORITHM";
}

/** 결과를 만든 모델·알고리즘 버전. '미연결'·'시연용'을 숨기지 않는다. */
export function ModelVersionInfo({ entries, className }: { entries: ModelVersionEntry[]; className?: string }) {
  return (
    <dl className={cn("divide-y divide-line text-sm", className)}>
      {entries.map((e) => {
        const pending = e.version.includes("미연결");
        return (
          <div key={e.component} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 py-2.5">
            <dt className="font-medium text-ink">{e.component}</dt>
            <dd className="row-span-2 self-center">
              <Badge tone={pending ? "neutral" : "info"}>{e.kind === "MODEL" ? "모델" : "알고리즘"}</Badge>
            </dd>
            <dd className="text-[13px] text-ink-2">
              {e.name} · <span className={cn("font-mono text-[12.5px]", pending ? "text-ink-3" : "text-ink")}>{e.version}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
