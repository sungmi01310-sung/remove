import type { Landmark } from "@remove/shared-types";
import { POSE_CONNECTIONS } from "@/lib/pose";

export interface AngleLabel {
  joint: number;
  value: number | null;
  label?: string;
}

export interface LandmarkOverlayProps {
  landmarks: Landmark[];
  /** 추적 관절(강조) */
  highlight?: number[];
  angles?: AngleLabel[];
  /** 가시성 임계값 미만 관절은 회색 점선 */
  minVisibility?: number;
  /** SVG 좌표 배율 (viewBox 0~100 기준) */
  scale?: number;
}

const HOT = "#7FB0FF";
const BASE = "#E6EEF9";
const LOW = "#7C8BA1";

/**
 * 관절 연결선·관절점·각도 라벨을 그리는 SVG 레이어(<g>). PoseCanvas 안에서 사용한다.
 * 신뢰도 높은 관절은 밝은 실선, 낮은 관절은 회색 점선으로 표시한다(docs/07 §4.3).
 */
export function LandmarkOverlay({ landmarks, highlight = [], angles = [], minVisibility = 0.5, scale = 100 }: LandmarkOverlayProps) {
  const map = new Map(landmarks.map((l) => [l.index, l]));
  const vis = (i: number) => map.get(i)?.visibility ?? 1;
  const P = (i: number) => {
    const l = map.get(i)!;
    return { x: l.x * scale, y: l.y * scale };
  };
  return (
    <g>
      {POSE_CONNECTIONS.map(([a, b]) => {
        if (!map.has(a) || !map.has(b)) return null;
        const p = P(a);
        const q = P(b);
        const low = vis(a) < minVisibility || vis(b) < minVisibility;
        const hot = highlight.includes(a) && highlight.includes(b);
        return (
          <line
            key={`${a}-${b}`}
            x1={p.x}
            y1={p.y}
            x2={q.x}
            y2={q.y}
            stroke={low ? LOW : hot ? HOT : BASE}
            strokeOpacity={hot ? 1 : 0.85}
            strokeWidth={hot ? 0.9 : 0.55}
            strokeDasharray={low ? "1.2 1" : undefined}
            strokeLinecap="round"
          />
        );
      })}
      {landmarks
        .filter((l) => l.index >= 11 || l.index === 0)
        .map((l) => {
          const low = (l.visibility ?? 1) < minVisibility;
          const hot = highlight.includes(l.index);
          return <circle key={l.index} cx={l.x * scale} cy={l.y * scale} r={hot ? 1.1 : 0.65} fill={low ? LOW : hot ? HOT : "#FFFFFF"} stroke="#0B1626" strokeWidth={0.25} />;
        })}
      {angles.map((a) => {
        if (!map.has(a.joint)) return null;
        const p = P(a.joint);
        const text = a.value == null ? "—" : `${Math.round(a.value)}°`;
        const w = Math.max(9, (a.label ? a.label.length * 2.2 : 0) + text.length * 2.1 + 2);
        return (
          <g key={`ang-${a.joint}`} transform={`translate(${p.x + 2.2} ${p.y - 5.2})`}>
            <rect width={w} height="4.6" rx="0.6" fill="#12243B" fillOpacity="0.88" />
            <text x="1.2" y="3.3" fontSize="3" fill="#FFFFFF" fontWeight="600" style={{ fontVariantNumeric: "tabular-nums" }}>
              {a.label ? `${a.label} ` : ""}
              {text}
            </text>
          </g>
        );
      })}
    </g>
  );
}
