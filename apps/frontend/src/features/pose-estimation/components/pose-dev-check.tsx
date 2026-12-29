"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
import type { PoseFrameRecord, PoseModelVariant } from "@remove/shared-types";
import { PoseWorkbench, type RecordingSlotContext } from "./pose-workbench";

/**
 * ?bench=1 일 때만: 벤치마크 스크립트(apps/frontend/scripts/pose-benchmark.mjs)가 읽을 수 있도록
 * 실제 측정값(perf·추론 시간 목록·엔진 정보)과 최근 실제 추론 프레임(최대 60개)을 window에 노출한다. 개발 화면 전용.
 */
function BenchProbe({ ctx }: { ctx: RecordingSlotContext }) {
  const ctxRef = useRef(ctx);
  useLayoutEffect(() => {
    ctxRef.current = ctx;
  });
  const { onFrame } = ctx;
  useEffect(() => {
    const frames: PoseFrameRecord[] = [];
    onFrame((f) => {
      frames.push(f);
      if (frames.length > 60) frames.shift();
    });
    (window as unknown as { __poseBench?: unknown }).__poseBench = {
      perf: () => ctxRef.current.perf(),
      durations: () => ctxRef.current.durations(),
      engine: () => ctxRef.current.engine,
      frames: () => frames.slice(),
    };
    return () => onFrame(null);
  }, [onFrame]);
  return null;
}

/** ?variant=LITE|FULL&path=main|worker&gpu=0|1 — 벤치마크 비교용 실행 조건 */
function Inner() {
  const sp = useSearchParams();
  const variant = (sp.get("variant")?.toUpperCase() === "LITE" ? "LITE" : "FULL") as PoseModelVariant;
  const bench = sp.get("bench") === "1";
  return (
    <PoseWorkbench
      key={`${variant}-${sp.get("path")}-${sp.get("gpu")}`}
      canStartCamera
      showInspectorDefault={!bench}
      initialVariant={variant}
      forceMainThread={sp.get("path") === "main"}
      preferGpu={sp.get("gpu") !== "0"}
      recordingSlot={bench ? (ctx) => <BenchProbe ctx={ctx} /> : undefined}
    />
  );
}

export function PoseDevCheck() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
