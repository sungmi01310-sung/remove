import { CalendarClock, ClipboardCheck, Dumbbell, MessagesSquare } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import type { ScheduleItem } from "@/types/domain";
import { formatMonthDay, formatTime } from "@/utils/format";

const kindIcon = { EXERCISE: Dumbbell, CONSULTATION: MessagesSquare, ASSESSMENT: ClipboardCheck } as const;
const kindLabel = { EXERCISE: "운동", CONSULTATION: "상담", ASSESSMENT: "측정" } as const;

/** 날짜별 일정 목록 (그룹: 날짜) */
export function ScheduleAgenda({ items, showPatient }: { items: ScheduleItem[]; showPatient?: boolean }) {
  const groups = new Map<string, ScheduleItem[]>();
  [...items].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)).forEach((i) => {
    const k = formatMonthDay(i.scheduledAt);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  if (items.length === 0) return <p className="flex items-center gap-2 py-6 text-sm text-ink-2"><CalendarClock aria-hidden className="size-4" />예정된 일정이 없습니다.</p>;
  return (
    <ol className="flex flex-col gap-6">
      {[...groups.entries()].map(([day, list]) => (
        <li key={day}>
          <h3 className="text-[14px] font-bold text-navy">{day}</h3>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
            {list.map((i) => {
              const Icon = kindIcon[i.kind];
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <span className="tabular w-12 font-semibold text-ink">{formatTime(i.scheduledAt)}</span>
                  <Icon aria-hidden className="size-4 text-ink-2" />
                  <span className="sr-only">{kindLabel[i.kind]}</span>
                  <span className="min-w-0 flex-1 text-[15px] text-ink">
                    {i.title}
                    {showPatient ? <span className="ml-2 text-[13px] text-ink-2">{i.patientName}</span> : null}
                  </span>
                  <span className="tabular text-[13px] text-ink-2">{i.durationMin}분</span>
                  <StatusBadge kind="schedule" status={i.status} />
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}
