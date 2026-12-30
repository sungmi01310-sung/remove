"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * 실제 마이크 입력 파형(Web Audio AnalyserNode 시간 영역 데이터) + 입력 레벨(RMS). 녹음 중일 때만 그린다.
 * 가짜 파형을 그리지 않는다 — 입력이 없으면 평평한 선. 레벨은 신호 크기 표시일 뿐 화자·감정 판단에 쓰지 않는다.
 */
export function LiveWaveform({ analyserRef, active }: { analyserRef: RefObject<AnalyserNode | null>; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let lastLevelAt = 0;
    const buf = new Float32Array(2048);
    const draw = (now: number) => {
      const analyser = analyserRef.current;
      const canvas = canvasRef.current;
      if (analyser && canvas) {
        analyser.getFloatTimeDomainData(buf);
        const g = canvas.getContext("2d");
        if (g) {
          const { width, height } = canvas;
          g.clearRect(0, 0, width, height);
          g.strokeStyle = "#1664E8";
          g.lineWidth = 2;
          g.beginPath();
          const step = buf.length / width;
          for (let x = 0; x < width; x++) {
            const v = buf[Math.floor(x * step)] ?? 0;
            const y = height / 2 - v * (height / 2) * 0.95;
            if (x === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
        }
        if (now - lastLevelAt > 200) {
          let sum = 0;
          for (const v of buf) sum += v * v;
          setLevel(Math.sqrt(sum / buf.length));
          lastLevelAt = now;
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active, analyserRef]);
  const db = level > 0 ? 20 * Math.log10(level) : -Infinity;
  const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
  return (
    <div className="flex flex-col gap-2" data-testid="audio-waveform">
      <canvas ref={canvasRef} width={600} height={90} className="h-[90px] w-full rounded-md border border-line bg-canvas" aria-label="실시간 마이크 입력 파형" />
      <div className="flex items-center gap-2 text-[12px] text-ink-3">
        <span>입력 레벨</span>
        <div className="h-2 flex-1 overflow-hidden rounded bg-canvas" role="meter" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Number.isFinite(db) ? Math.round(db) : -60} aria-label="입력 레벨">
          <div className="h-full bg-[#1664E8]" style={{ width: `${pct}%` }} />
        </div>
        <span className="w-24 tabular-nums" data-testid="audio-level" data-level={Number.isFinite(db) ? db.toFixed(1) : "-inf"}>
          {Number.isFinite(db) ? `${db.toFixed(0)} dBFS` : "입력 없음"}
        </span>
      </div>
    </div>
  );
}
