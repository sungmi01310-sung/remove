"use client";

import { Badge } from "@/components/ui/badge";
import { useLiveStore } from "./live-store";
import { CONNECTION_LABEL, FEEDBACK_TEXT, MOTION_STATE_LABEL, QUALITY_LABEL } from "./labels";
import { LiveCharts } from "./live-charts";

/** 실시간 상태 요약(연결·잠정 반복·동작 상태·품질·최근 피드백) + 6개 그래프. 결과는 모두 '실시간 잠정 값' */
export function LiveStatusView({ showNetwork }: { showNetwork: boolean }) {
  const s = useLiveStore();
  const q = s.quality ?? s.snapshot?.latestQuality;
  const range = s.snapshot ? { lower: s.snapshot.configuredRange.lower, upper: s.snapshot.configuredRange.upper } : null;
  const last = s.series.length ? s.series[s.series.length - 1]! : null;
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="live-summary">
        <Item label="연결" testId="live-connection" value={<Badge tone={s.connection === "CONNECTED" ? "success" : s.connection === "RECONNECTING" || s.connection === "STALE" ? "warning" : "neutral"}>{CONNECTION_LABEL[s.connection]}</Badge>} />
        <Item label="잠정 반복 수" testId="live-count" value={<span className="text-[22px] font-bold tabular-nums">{s.count}</span>} />
        <Item label="동작 상태" testId="live-motion-state" value={MOTION_STATE_LABEL[s.motionState]} />
        <Item label="현재 각도(평활)" testId="live-angle" value={last?.smoothed !== null && last?.smoothed !== undefined ? `${last.smoothed.toFixed(1)}°` : "—"} />
        <Item label="측정 품질" testId="live-quality" value={q ? QUALITY_LABEL[q.status] : "—"} />
      </dl>
      <ul className="flex flex-col gap-1" aria-live="polite" data-testid="live-feedback">
        {s.feedback.slice(0, 3).map((f) => (
          <li key={f.feedbackId} className="text-[13px] text-ink-2" data-feedback-type={f.feedbackType}>
            · {FEEDBACK_TEXT[f.feedbackType]}
          </li>
        ))}
      </ul>
      <LiveCharts series={s.series} network={s.network} range={range} showNetwork={showNetwork} />
      {showNetwork ? (
        <p className="text-[12px] text-ink-3" data-testid="live-counters">
          전송 Batch {s.counters.sentBatches} · 수락 {s.counters.acceptedBatches} · 중복 {s.counters.duplicateBatches} · 브라우저에서 건너뛴 프레임 {s.counters.clientDroppedFrames} · 서버에서 건너뛴 프레임 {s.counters.serverDroppedFrames} · 세대 {s.generation}
        </p>
      ) : (
        <p className="text-[12px] text-ink-3" data-testid="live-counters">서버에서 건너뛴 프레임 {s.counters.serverDroppedFrames} · 세대 {s.generation}</p>
      )}
    </div>
  );
}

function Item({ label, value, testId }: { label: string; value: React.ReactNode; testId: string }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2">
      <dt className="text-[12px] text-ink-3">{label}</dt>
      <dd className="mt-1 text-[14px] font-semibold text-ink" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
