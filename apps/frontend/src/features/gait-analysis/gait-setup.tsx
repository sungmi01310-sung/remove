"use client";

import type { GaitCaptureView, WalkingDirection, WalkingMode } from "@remove/shared-types";
import { GAIT_SUPPORTED_DIRECTIONS, GAIT_SUPPORTED_VIEWS } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import type { LiveFrame } from "@/features/pose-estimation/hooks/use-pose-estimation";
import { DIRECTION_LABEL, GAIT_RECORDING_FPS, GAIT_VIEW_LABEL, MODE_LABEL } from "./labels";

export interface GaitProtocol {
  captureView: GaitCaptureView;
  walkingDirection: WalkingDirection;
  walkingMode: WalkingMode;
}

/** 하체 Landmark(MediaPipe 23~32) + 몸통 기준(11·12) — 화면 강조용 */
export const GAIT_LANDMARKS = [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32] as const;
const FOOT: Record<"LEFT" | "RIGHT", { ankle: number; heel: number; toe: number }> = {
  LEFT: { ankle: 27, heel: 29, toe: 31 },
  RIGHT: { ankle: 28, heel: 30, toe: 32 },
};

export const isSupportedProtocol = (p: GaitProtocol) =>
  GAIT_SUPPORTED_VIEWS.includes(p.captureView) && GAIT_SUPPORTED_DIRECTIONS.includes(p.walkingDirection) && p.walkingMode === "OVERGROUND";

/**
 * STEP 12 보행 촬영 프로토콜 선택. MVP 분석 지원은 고정 카메라 측면 직선 바닥 보행이다.
 * 정면·후면·트레드밀도 기록할 수 있지만 분석 결과는 UNSUPPORTED_PROTOCOL로 표시된다(임의 수치 없음).
 */
export function GaitSetup({ value, onChange, disabled }: { value: GaitProtocol; onChange: (v: GaitProtocol) => void; disabled: boolean }) {
  const supported = isSupportedProtocol(value);
  return (
    <Panel title="보행 촬영 프로토콜" description="촬영 방향과 진행 방향은 직접 선택합니다. 서버는 실제 골반 이동으로 진행 방향을 보조 확인하며, 자동으로 바꾸지 않습니다.">
      <div className="flex flex-col gap-3" data-testid="gait-setup">
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            촬영 방향
            <Select
              data-testid="gait-view"
              value={value.captureView}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, captureView: e.target.value as GaitCaptureView })}
              options={(["LEFT_SIDE", "RIGHT_SIDE", "FRONT", "BACK"] as const).map((v) => ({ value: v, label: GAIT_VIEW_LABEL[v] }))}
            />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            진행 방향(원본 영상 기준)
            <Select
              data-testid="gait-direction"
              value={value.walkingDirection}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, walkingDirection: e.target.value as WalkingDirection })}
              options={(["IMAGE_LEFT_TO_RIGHT", "IMAGE_RIGHT_TO_LEFT", "TOWARDS_CAMERA", "AWAY_FROM_CAMERA", "UNKNOWN"] as const).map((v) => ({ value: v, label: DIRECTION_LABEL[v] }))}
            />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            보행 모드
            <Select
              data-testid="gait-mode"
              value={value.walkingMode}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, walkingMode: e.target.value as WalkingMode })}
              options={(["OVERGROUND", "TREADMILL", "UNKNOWN"] as const).map((v) => ({ value: v, label: MODE_LABEL[v] }))}
            />
          </label>
        </div>
        {supported ? null : (
          <Alert tone="warning" title="이 촬영 조건은 보행 이벤트 분석을 지원하지 않습니다.">
            기록은 저장되지만 분석 결과는 「지원하지 않는 촬영 조건」으로 표시됩니다. 측면 촬영 · 영상 좌우 진행 · 바닥 보행을 선택하세요.
          </Alert>
        )}
        <ul className="list-disc pl-5 text-[12px] text-ink-3">
          <li>카메라를 고정하고 한 사람만 화면에 들어오게 하세요. 다른 사람이 지나가면 분석에서 제외될 수 있습니다.</li>
          <li>발목·발뒤꿈치·발끝이 처음부터 끝까지 화면에 보이도록 충분히 멀리서 촬영하세요.</li>
          <li>화면을 가로질러 한 방향으로 걷습니다. 멈춤·방향 전환 구간은 분석에서 제외됩니다.</li>
          <li>보행 기록은 {GAIT_RECORDING_FPS} FPS로 저장합니다. 기기의 실제 추론 FPS가 낮으면(12 FPS 미만) 분석이 「데이터 부족」으로 표시됩니다.</li>
          <li>걸음 수·시간·횟수를 지정하지 않습니다. 안전한 환경에서만 촬영하세요.</li>
        </ul>
      </div>
    </Panel>
  );
}

function footState(live: LiveFrame | null, side: "LEFT" | "RIGHT"): { visible: number; total: number } {
  const n = live?.frame.normalized;
  if (!n) return { visible: 0, total: 3 };
  const ids = Object.values(FOOT[side]);
  const visible = ids.filter((i) => {
    const t = n[i];
    if (!t) return false;
    const [x, y, , vis, pres] = t;
    const inFrame = x >= 0 && x <= 1 && y >= 0 && y <= 1;
    return inFrame && (vis === null || vis >= 0.5) && (pres === null || pres >= 0.5);
  }).length;
  return { visible, total: ids.length };
}

/**
 * 실시간 발 추적 상태(화면 안내 전용 — 저장·분석하지 않음). 초당 4회 갱신되는 최신 추론 프레임으로 판단한다.
 * 측면 촬영에서 카메라 반대쪽 발은 가려질 수 있다.
 */
export function GaitLiveStatus({ live, inferenceFps, protocol }: { live: LiveFrame | null; inferenceFps: number | null; protocol: GaitProtocol }) {
  const left = footState(live, "LEFT");
  const right = footState(live, "RIGHT");
  const tone = (s: { visible: number; total: number }) => (s.visible === s.total ? "success" : s.visible > 0 ? "warning" : "neutral");
  const lowFps = inferenceFps !== null && inferenceFps > 0 && inferenceFps < 12;
  return (
    <Panel title="발 추적 상태" description="화면 안내용입니다. 저장되지 않으며 분석 결과가 아닙니다.">
      <div className="flex flex-col gap-2 text-[13px]" data-testid="gait-live-status">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-3">왼발(발목·뒤꿈치·발끝)</span>
          <span data-testid="gait-left-foot"><Badge tone={tone(left)}>{live ? `${left.visible}/${left.total} 보임` : "—"}</Badge></span>
          <span className="ml-2 text-ink-3">오른발</span>
          <span data-testid="gait-right-foot"><Badge tone={tone(right)}>{live ? `${right.visible}/${right.total} 보임` : "—"}</Badge></span>
        </div>
        <p className="text-ink-2">
          촬영 방향 {GAIT_VIEW_LABEL[protocol.captureView]} · 진행 {DIRECTION_LABEL[protocol.walkingDirection]} · 추론 FPS {inferenceFps ? inferenceFps.toFixed(1) : "—"}
        </p>
        {lowFps ? <Alert tone="warning" title="추론 FPS가 낮습니다.">12 FPS 미만이면 보행 이벤트를 검출하지 않습니다(보간으로 FPS를 올려도 새 관측 정보가 생기지 않습니다).</Alert> : null}
        {live && left.visible + right.visible === 0 ? <p className="text-[12px] text-ink-3">발이 보이지 않습니다. 카메라를 더 멀리 두거나 아래쪽을 비추세요.</p> : null}
      </div>
    </Panel>
  );
}
