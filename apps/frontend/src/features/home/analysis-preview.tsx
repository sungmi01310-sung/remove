import { CameraViewport, StageChip } from "@/components/ai/camera-viewport";
import { MotionCounter } from "@/components/ai/motion-counter";
import { PoseCanvas } from "@/components/ai/pose-canvas";
import { armCurl } from "@/lib/pose";
import { syntheticAngleSeries } from "@/mocks/motion-sessions";

/** 미니 각도 그래프 (홈에서는 Recharts를 불러오지 않고 SVG 경로로 그린다) */
function Sparkline() {
  const s = syntheticAngleSeries({ seed: 7, reps: 4, start: 160, target: 60, repMs: 2400 });
  const max = s.at(-1)!.tMs;
  const d = s.filter((p) => p.angle != null).map((p, i) => `${i === 0 ? "M" : "L"}${((p.tMs / max) * 300).toFixed(1)},${(((180 - (p.angle ?? 0)) / 140) * 80).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 -4 300 92" className="h-24 w-full" aria-hidden>
      <line x1="0" x2="300" y1={((180 - 60) / 140) * 80} y2={((180 - 60) / 140) * 80} stroke="#9fb0c6" strokeDasharray="4 3" />
      <path d={d} fill="none" stroke="#7FB0FF" strokeWidth="2" />
    </svg>
  );
}

export function AnalysisPreview() {
  return (
    <section aria-labelledby="preview-title" className="bg-navy py-24 text-white lg:py-28">
      <div className="container-page">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-[13px] font-bold tracking-[0.16em] text-[#9cc0ff]">ANALYSIS PREVIEW</p>
            <h2 id="preview-title" className="mt-4 text-section font-[800] tracking-[-0.02em]">RE:MOVE의 분석 화면</h2>
          </div>
          <p className="rounded-sm bg-[#fff7e0] px-3 py-1.5 text-[13px] font-semibold text-[#5c3b00]">아래 화면은 가상의 시연 결과이며 실제 측정값이 아닙니다.</p>
        </div>

        <div className="mt-12 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
          <CameraViewport
            label="팔꿈치 굽힘 운동 분석 화면 예시 — 시연용 스켈레톤"
            topLeft={<StageChip tone="live">● 측정 중</StageChip>}
            topRight={<StageChip tone="demo">시연용 스켈레톤</StageChip>}
            bottom={<p className="rounded-md bg-[#12243B]/85 px-3 py-2 text-[13px] text-[#dbe5f2]">오른쪽 팔꿈치 추적 · 인식 품질 좋음 · 30fps (시연)</p>}
          >
            <PoseCanvas landmarks={armCurl(74)} highlight={[12, 14, 16]} angles={[{ joint: 14, value: 74, label: "팔꿈치" }]} />
          </CameraViewport>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
            <div className="flex items-center justify-between gap-6 rounded-lg bg-navy-800 p-5 ring-1 ring-white/10">
              <MotionCounter count={7} target={10} set={2} totalSets={3} tone="dark" />
              <dl className="text-right text-[13px]">
                <dt className="text-navy-300">현재 각도</dt>
                <dd className="tabular text-xl font-bold">74°</dd>
                <dt className="mt-2 text-navy-300">목표</dt>
                <dd className="tabular font-semibold">60°</dd>
              </dl>
            </div>
            <div className="rounded-lg bg-navy-800 p-5 ring-1 ring-white/10">
              <p className="text-[13px] font-semibold text-navy-300">움직임 시계열 · 팔꿈치 각도(°)</p>
              <Sparkline />
            </div>
            <div className="rounded-lg bg-navy-800 p-5 ring-1 ring-white/10 sm:col-span-2 lg:col-span-1">
              <p className="text-[13px] font-semibold text-[#c4bcf2]">◇ AI 초안 · 치료사 검토 전</p>
              <p className="mt-2 text-[14px] leading-relaxed text-[#dbe5f2]">S — 운동 초반 2~3회 팔꿈치 안쪽 뻐근함, 반복 중 감소했다고 말함. <span className="text-[#9cc0ff]">[근거 #4 · 0:19]</span></p>
            </div>
          </div>
        </div>
        <ul className="mt-8 grid gap-x-8 gap-y-3 text-[14px] text-[#c9d6e8] sm:grid-cols-2 lg:grid-cols-5">
          {["관절 랜드마크", "동작 횟수", "움직임 시계열", "치료 기록", "분석 보고서"].map((t, i) => (
            <li key={t} className="flex items-baseline gap-2 border-t border-white/15 pt-3"><span className="tabular text-[12px] text-[#9cc0ff]">0{i + 1}</span>{t}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
