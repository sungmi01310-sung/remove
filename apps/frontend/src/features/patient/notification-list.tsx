"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { NotificationItem } from "@/types/domain";
import { formatDateTime } from "@/utils/format";

export function NotificationList({ items: initial }: { items: NotificationItem[] }) {
  const [items, setItems] = useState(initial);
  const unread = items.filter((i) => !i.read).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <p className="text-[15px] text-ink" aria-live="polite">읽지 않은 알림 <strong className="tabular">{unread}</strong>건</p>
        <Button size="sm" variant="secondary" disabled={unread === 0} onClick={() => setItems((xs) => xs.map((x) => ({ ...x, read: true })))}>모두 읽음 (시연)</Button>
      </div>
      <ul className="flex flex-col gap-2">
        {items.map((n) => (
          <li key={n.id} className={cn("rounded-lg border bg-surface p-4", n.read ? "border-line" : "border-primary-200 shadow-[inset_3px_0_0_#1664E8]")}>
            <div className="flex flex-wrap items-center gap-2">
              {!n.read ? <span className="text-[12px] font-bold text-primary">● 새 알림</span> : null}
              <p className="text-[16px] font-semibold text-ink">{n.title}</p>
              <span className="tabular ml-auto text-[13px] text-ink-2">{formatDateTime(n.createdAt)}</span>
            </div>
            <p className="mt-1 text-[15px] text-ink-2">{n.body}</p>
            {n.href ? (
              <Link href={n.href} onClick={() => setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read: true } : x)))} className="mt-2 inline-flex min-h-9 items-center text-sm font-semibold text-primary hover:underline">
                확인하기
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
