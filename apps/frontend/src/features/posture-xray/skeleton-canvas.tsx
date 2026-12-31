"use client";

import { Rotate3d } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { metricRegion, measureLine } from "./metric-overlay";
import { loadModel } from "./skeleton-model";
import type { SkeletonScene } from "./skeleton-scene";

const wrap = (deg: number) => ((deg % 360) + 360) % 360;
const SPIN_MS = 5200;

/** 표준 골격 모형. 끌기·방향키·360° 버튼으로 돌린다. 측정에 쓴 관절과 측정 각도만 노란색으로 표시한다. */
export function SkeletonCanvas({ metric, value, startYaw, label }: { metric: string | null; value: number | null; startYaw: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; yaw: number } | null>(null);
  const frame = useRef(0);
  const [yaw, setYaw] = useState(startYaw);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [spinning, setSpinning] = useState(false);
  const [scene, setScene] = useState<SkeletonScene | null>(null);
  const [failed, setFailed] = useState(false);

  // three.js와 모형 파일은 이 화면을 열 때만 내려받는다. WebGL이 없거나 실패해도 수치 카드는 그대로 쓸 수 있다
  useEffect(() => {
    const el = canvas.current;
    let made: SkeletonScene | null = null;
    let gone = false;
    void Promise.all([import("./skeleton-scene"), loadModel()])
      .then(([m, parts]) => {
        if (gone || !el) return;
        made = new m.SkeletonScene(el, parts);
        setScene(made);
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      made?.dispose();
      setScene(null);
    };
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ width: Math.round(e!.contentRect.width), height: Math.round(e!.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!scene || size.width === 0 || size.height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    scene.render({ ...size, dpr, yaw: (yaw * Math.PI) / 180, highlight: metric ? metricRegion(metric) : [], line: metric ? measureLine(metric, value) : null });
  }, [scene, yaw, size, metric, value]);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    setSpinning(false);
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const spin = () => {
    if (spinning) return stop();
    // 움직임 줄이기 설정이면 돌리지 않고 90°씩 넘긴다
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setYaw((v) => wrap(v + 90));
    const from = yaw;
    let t0 = 0;
    const tick = (t: number) => {
      t0 ||= t;
      const p = Math.min(1, (t - t0) / SPIN_MS);
      setYaw(wrap(from + 360 * p));
      if (p < 1) frame.current = requestAnimationFrame(tick);
      else setSpinning(false);
    };
    setSpinning(true);
    frame.current = requestAnimationFrame(tick);
  };

  return (
    <div className="flex flex-col items-center">
      <div ref={box} className="relative h-[520px] w-full md:h-[680px]">
        <canvas
          ref={canvas}
          role="img"
          aria-label={label}
          data-testid="xray-canvas"
          data-yaw={Math.round(yaw)}
          data-ready={scene !== null}
          className="absolute inset-0 h-full w-full drop-shadow-[0_0_7px_rgba(120,215,255,0.45)] cursor-grab touch-pan-y active:cursor-grabbing"
          onPointerDown={(e) => {
            stop();
            drag.current = { x: e.clientX, yaw };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current) setYaw(wrap(drag.current.yaw - (e.clientX - drag.current.x) * 0.6));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
        {scene ? null : (
          <p role="status" className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-[13.5px] leading-6 text-[#a9c9d8]">
            {failed ? "이 기기에서는 3D 모형을 표시할 수 없습니다. 측정값은 그대로 확인할 수 있습니다." : "모형을 불러오는 중입니다."}
          </p>
        )}
      </div>
      <div className="flex w-full max-w-[320px] items-center gap-3">
        <button
          type="button"
          onClick={spin}
          aria-pressed={spinning}
          data-testid="xray-spin"
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[#1f7fd1] px-4 text-[13.5px] font-semibold text-white hover:bg-[#2b8ee2] focus-visible:outline-white"
        >
          <Rotate3d size={18} aria-hidden />
          {spinning ? "멈춤" : "360°"}
        </button>
        <input
          type="range"
          min={0}
          max={359}
          value={Math.round(yaw)}
          onChange={(e) => {
            stop();
            setYaw(Number(e.target.value));
          }}
          aria-label="모형 방향"
          aria-valuetext={`${Math.round(yaw)}도`}
          className="h-11 w-full accent-[#7fd4f5] [color-scheme:dark] focus-visible:outline-white"
        />
      </div>
    </div>
  );
}
