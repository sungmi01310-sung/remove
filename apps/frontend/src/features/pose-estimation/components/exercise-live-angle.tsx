"use client";

import type { ExerciseAnalysisCatalogItem } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { METRIC_NAME, flagText } from "../constants/exercise-labels";
import type { LiveFrame } from "../hooks/use-pose-estimation";
import { measureJointAngle } from "../utils/joint-angle";

/**
 * 실시간 각도 미리보기(임시 값). 초당 4회 갱신되는 최신 프레임으로 브라우저에서 계산하며 저장하지 않는다.
 * 최종 각도·반복 수는 기록 후 서버 분석에서만 나온다(이 값으로 반복을 세지 않음).
 */
export function ExerciseLiveAngle({ live, item, landmarks }: { live: LiveFrame | null; item: ExerciseAnalysisCatalogItem | null; landmarks: [number, number, number] | null }) {
  if (!item || !landmarks) return null;
  const f = live?.frame ?? null;
  const r = f ? measureJointAngle(f.normalized, f.frameWidth, f.frameHeight, landmarks, item.angleConvention) : null;
  return (
    <Panel title="실시간 각도 미리보기" description="화면 안내용 임시 값입니다. 저장되지 않으며 분석 결과가 아닙니다.">
      <div className="flex flex-col gap-2" data-testid="exercise-live-angle" data-reason={r?.reason ?? "NO_FRAME"}>
        <div className="flex items-baseline gap-3">
          <span className="text-[13px] text-ink-3">{METRIC_NAME[item.primaryMetric] ?? item.primaryMetric}</span>
          <Badge tone="neutral">임시</Badge>
        </div>
        <p className="text-[32px] font-bold tabular-nums text-navy" data-testid="live-angle-value">
          {r?.primaryAngle !== null && r?.primaryAngle !== undefined ? `${r.primaryAngle.toFixed(0)}°` : "—"}
        </p>
        <p className="text-[12.5px] text-ink-2">{!r ? "카메라를 켜면 각도를 미리 볼 수 있습니다." : r.reason === "OK" ? "측정 관절 3개가 보입니다." : `측정할 수 없음: ${flagText(r.reason)}`}</p>
        <p className="text-[11.5px] text-ink-3">계산: 종횡비 보정 픽셀 좌표의 2D 내부각(서버와 같은 식). 화면 거울 표시는 계산에 쓰지 않습니다.</p>
      </div>
    </Panel>
  );
}
