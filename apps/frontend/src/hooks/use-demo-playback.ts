"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 가상 시계열 재생 타이머(시연용). 실제 영상·센서 입력이 아니라 경과 시간만 진행한다.
 * speed 배율, 끝에 도달하면 onEnd 호출.
 */
export function useDemoPlayback(durationMs: number, opts: { tickMs?: number; speed?: number; onEnd?: () => void } = {}) {
  const { tickMs = 100, speed = 1 } = opts;
  const [positionMs, setPositionMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const onEnd = useRef(opts.onEnd);
  useEffect(() => {
    onEnd.current = opts.onEnd;
  });

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setPositionMs((p) => {
        const next = Math.min(durationMs, p + tickMs * speed);
        if (next >= durationMs) {
          setPlaying(false);
          queueMicrotask(() => onEnd.current?.());
        }
        return next;
      });
    }, tickMs);
    return () => clearInterval(id);
  }, [playing, durationMs, tickMs, speed]);

  const play = useCallback(() => setPlaying(true), []);
  const pause = useCallback(() => setPlaying(false), []);
  const seek = useCallback((ms: number) => setPositionMs(Math.max(0, Math.min(durationMs, ms))), [durationMs]);
  const reset = useCallback(() => {
    setPlaying(false);
    setPositionMs(0);
  }, []);

  return { positionMs, playing, play, pause, seek, reset, durationMs };
}
