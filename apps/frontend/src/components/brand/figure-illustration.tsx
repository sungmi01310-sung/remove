import type { Landmark } from "@remove/shared-types";
import { armCurl, POSE_CONNECTIONS, seatedKneeExtension, shoulderAbduction, standingFront, walkingSide } from "@/lib/pose";
import { cn } from "@/lib/cn";

/**
 * RE:MOVE 일러스트 언어: 관절 랜드마크 선 그림.
 * 실사 사진(docs/19 목록)이 준비되기 전까지 사진 자리를 대신하며, 실제 인물·환자처럼 보이게 만들지 않는다.
 * 좌표는 lib/pose.ts의 기하 계산으로 만든 것이며 AI 추론 결과가 아니다.
 */
export type IllustrationScene = "arm-curl" | "knee-extension" | "shoulder-abduction" | "single-leg-stand" | "walk" | "posture-front" | "consultation" | "rehab-session";

function Figure({ landmarks, stroke, accent, highlight = [], dx = 0, dy = 0, scale = 0.9, joints = true }: { landmarks: Landmark[]; stroke: string; accent: string; highlight?: number[]; dx?: number; dy?: number; scale?: number; joints?: boolean }) {
  const map = new Map(landmarks.map((l) => [l.index, l]));
  // 전체 도형을 중심 기준으로 축소해 여백을 둔다
  const X = (v: number) => dx + 50 + (v - 0.5) * 100 * scale;
  const Y = (v: number) => dy + 50 + (v - 0.5) * 100 * scale;
  const head = map.get(0)!;
  const ls = map.get(11)!;
  const rs = map.get(12)!;
  const neck = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
  const headY = head.y - 0.01;
  return (
    <g>
      <circle cx={X(head.x)} cy={Y(headY)} r={3.3 * scale} fill="none" stroke={stroke} strokeWidth={1.2} />
      <line x1={X(head.x)} y1={Y(headY) + 3.3 * scale} x2={X(neck.x)} y2={Y(neck.y)} stroke={stroke} strokeWidth={1.2} strokeLinecap="round" />
      {POSE_CONNECTIONS.filter(([a]) => a >= 11).map(([a, b]) => {
        const p = map.get(a)!;
        const q = map.get(b)!;
        const hot = highlight.includes(a) && highlight.includes(b);
        return <line key={`${a}-${b}`} x1={X(p.x)} y1={Y(p.y)} x2={X(q.x)} y2={Y(q.y)} stroke={hot ? accent : stroke} strokeWidth={hot ? 1.8 : 1.2} strokeLinecap="round" />;
      })}
      {joints
        ? [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map((i) => {
            const p = map.get(i)!;
            return <circle key={i} cx={X(p.x)} cy={Y(p.y)} r={highlight.includes(i) ? 1.4 : 0.9} fill={highlight.includes(i) ? accent : stroke} />;
          })
        : null}
    </g>
  );
}

export function FigureIllustration({ scene, tone = "light", className, label }: { scene: IllustrationScene; tone?: "light" | "dark"; className?: string; label: string }) {
  const dark = tone === "dark";
  const bg = dark ? "#12243B" : "#EEF3FA";
  const grid = dark ? "#1F3757" : "#DCE5F1";
  const stroke = dark ? "#C8D6EA" : "#284565";
  const accent = dark ? "#7FB0FF" : "#1664E8";
  const floor = dark ? "#2A4566" : "#C5D2E3";

  let content: React.ReactNode;
  switch (scene) {
    case "arm-curl":
      content = (
        <>
          {[170, 120, 70].map((a, i) => (
            <g key={a} opacity={i === 2 ? 1 : 0.28 + i * 0.2}>
              <Figure landmarks={armCurl(a)} stroke={stroke} accent={accent} highlight={i === 2 ? [12, 14, 16] : []} dx={0} joints={i === 2} />
            </g>
          ))}
        </>
      );
      break;
    case "knee-extension":
      content = (
        <>
          <path d="M34 60 h22 v28 M36 60 v28 M34 58 v-22" stroke={floor} strokeWidth="2" fill="none" />
          {[95, 130, 165].map((a, i) => (
            <g key={a} opacity={i === 2 ? 1 : 0.3 + i * 0.2}>
              <Figure landmarks={seatedKneeExtension(a)} stroke={stroke} accent={accent} highlight={i === 2 ? [24, 26, 28] : []} joints={i === 2} />
            </g>
          ))}
        </>
      );
      break;
    case "shoulder-abduction":
      content = [10, 45, 85].map((a, i) => (
        <g key={a} opacity={i === 2 ? 1 : 0.28 + i * 0.2}>
          <Figure landmarks={shoulderAbduction(a)} stroke={stroke} accent={accent} highlight={i === 2 ? [11, 13, 15, 12, 14, 16] : []} joints={i === 2} />
        </g>
      ));
      break;
    case "single-leg-stand": {
      const lm = standingFront().map((l) => (l.index === 25 ? { ...l, x: l.x + 0.04, y: l.y - 0.1 } : l.index === 27 || l.index === 29 || l.index === 31 ? { ...l, x: l.x + 0.01, y: l.y - 0.14 } : l));
      content = <Figure landmarks={lm} stroke={stroke} accent={accent} highlight={[24, 26, 28]} />;
      break;
    }
    case "walk":
      content = [0.05, 0.3, 0.55, 0.8].map((ph, i) => <Figure key={ph} landmarks={walkingSide(ph, 0.2 + i * 0.2)} stroke={stroke} accent={accent} highlight={i === 3 ? [23, 25, 27, 24, 26, 28] : []} scale={0.85} joints={i === 3} />);
      break;
    case "posture-front":
      content = (
        <>
          <line x1="50" y1="6" x2="50" y2="94" stroke={accent} strokeDasharray="2 2" strokeWidth="0.6" />
          <line x1="30" y1="25.5" x2="70" y2="25.5" stroke={accent} strokeDasharray="2 2" strokeWidth="0.6" />
          <line x1="34" y1="53" x2="66" y2="53" stroke={accent} strokeDasharray="2 2" strokeWidth="0.6" />
          <Figure landmarks={standingFront({ shoulderTilt: 2, pelvisTilt: 1 })} stroke={stroke} accent={accent} highlight={[11, 12, 23, 24]} />
        </>
      );
      break;
    case "consultation":
      content = (
        <>
          <Figure landmarks={seatedKneeExtension(92)} stroke={stroke} accent={accent} dx={-10} scale={0.8} joints={false} />
          <g transform="translate(100 0) scale(-1 1)">
            <Figure landmarks={seatedKneeExtension(92)} stroke={stroke} accent={accent} dx={-10} scale={0.8} joints={false} />
          </g>
          <rect x="40" y="56" width="20" height="2" fill={floor} />
          {Array.from({ length: 14 }, (_, i) => (
            <rect key={i} x={38 + i * 1.8} y={36 - [3, 6, 4, 9, 5, 7, 3, 8, 4, 6, 2, 5, 7, 3][i]! / 2} width="1" height={[3, 6, 4, 9, 5, 7, 3, 8, 4, 6, 2, 5, 7, 3][i]!} fill={accent} />
          ))}
        </>
      );
      break;
    case "rehab-session":
      content = (
        <>
          <g opacity="0.55">
            <Figure landmarks={standingFront()} stroke={stroke} accent={accent} dx={-24} scale={0.78} dy={4} joints={false} />
          </g>
          <Figure landmarks={shoulderAbduction(70)} stroke={stroke} accent={accent} highlight={[11, 13, 15]} dx={16} scale={0.78} dy={4} />
        </>
      );
      break;
  }

  return (
    <svg role="img" aria-label={label} viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" className={cn("block h-full w-full", className)} style={{ background: bg }}>
      <defs>
        <pattern id={`g-${scene}-${tone}`} width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M10 0H0V10" fill="none" stroke={grid} strokeWidth="0.3" />
        </pattern>
      </defs>
      <rect width="100" height="100" fill={`url(#g-${scene}-${tone})`} />
      <line x1="0" y1="91" x2="100" y2="91" stroke={floor} strokeWidth="0.6" />
      {content}
    </svg>
  );
}
