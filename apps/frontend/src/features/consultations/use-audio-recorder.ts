"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type RecorderState = "IDLE" | "REQUESTING_PERMISSION" | "RECORDING" | "PAUSED" | "STOPPING" | "PREVIEW_READY" | "ERROR";
export type RecorderError = "PERMISSION_DENIED" | "NO_MICROPHONE" | "UNSUPPORTED_BROWSER" | "DEVICE_DISCONNECTED" | "RECORDER_ERROR" | "EMPTY_RECORDING";

/** 서버 디코더(PyAV)로 확인한 컨테이너 중 브라우저가 지원하는 첫 번째를 쓴다(Chrome·Edge·Firefox: webm/opus, Safari: mp4/aac) */
const CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"] as const;

export function pickMimeType(isSupported: (t: string) => boolean = (t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)): string | null {
  for (const c of CANDIDATES) if (isSupported(c)) return c;
  return null;
}
/** 업로드 MIME(코덱 파라미터 제외) */
export const baseMime = (t: string) => t.split(";")[0]!.trim();

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  url: string;
}

/**
 * 브라우저 상담 녹음(MediaRecorder + Web Audio 분석).
 * - 사용자가 '녹음 시작'을 누르기 전에는 마이크 권한을 요청하지 않는다. audio: true, video: false
 * - 일시정지 시간은 녹음 시간에서 뺀다. 최대 녹음 시간에 도달하면 자동 종료
 * - 종료·취소·언마운트 시 MediaStreamTrack.stop(), AudioContext.close(), Object URL 해제(마이크가 켜진 채 남지 않게)
 * - 마이크 연결이 끊기면(track ended) 녹음을 멈추고 DEVICE_DISCONNECTED로 알린다
 * - 녹음 데이터는 메모리에만 둔다(localStorage·IndexedDB에 저장하지 않음). 새로고침하면 사라진다
 * - 음성 크기·높낮이로 화자·감정·환자 상태를 판단하지 않는다(파형·입력 레벨 표시만)
 */
export function useAudioRecorder(maxDurationMs: number) {
  const [state, setState] = useState<RecorderState>("IDLE");
  const [error, setError] = useState<RecorderError | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [result, setResult] = useState<RecordingResult | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const timeRef = useRef({ startedAt: 0, accumulated: 0 });
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const urlRef = useRef<string | null>(null);
  const mimeRef = useRef<string>("");

  const elapsedNow = useCallback(() => timeRef.current.accumulated + (timeRef.current.startedAt ? performance.now() - timeRef.current.startedAt : 0), []);

  const releaseDevices = useCallback(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    analyserRef.current = null;
  }, []);

  const revokeUrl = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }, []);

  const finish = useCallback(() => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive") return;
    timeRef.current.accumulated = elapsedNow();
    timeRef.current.startedAt = 0;
    setState("STOPPING");
    rec.stop();
  }, [elapsedNow]);

  const start = useCallback(async () => {
    setError(null);
    revokeUrl();
    setResult(null);
    const mime = pickMimeType();
    if (!navigator.mediaDevices?.getUserMedia || !mime) {
      setState("ERROR");
      setError("UNSUPPORTED_BROWSER");
      return;
    }
    setState("REQUESTING_PERMISSION");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (e) {
      const name = (e as DOMException).name;
      setState("ERROR");
      setError(name === "NotAllowedError" || name === "SecurityError" ? "PERMISSION_DENIED" : name === "NotFoundError" ? "NO_MICROPHONE" : "RECORDER_ERROR");
      return;
    }
    streamRef.current = stream;
    mimeRef.current = mime;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(analyser);
    ctxRef.current = ctx;
    analyserRef.current = analyser;
    const rec = new MediaRecorder(stream, { mimeType: mime });
    chunksRef.current = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunksRef.current.push(e.data);
    rec.onerror = () => {
      setError("RECORDER_ERROR");
      finish();
    };
    rec.onstop = () => {
      releaseDevices();
      const blob = new Blob(chunksRef.current, { type: baseMime(mimeRef.current) });
      chunksRef.current = [];
      if (blob.size === 0) {
        setState("ERROR");
        setError((prev) => prev ?? "EMPTY_RECORDING");
        return;
      }
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setResult({ blob, mimeType: baseMime(mimeRef.current), durationMs: Math.round(timeRef.current.accumulated), url });
      setState("PREVIEW_READY");
    };
    for (const track of stream.getAudioTracks()) {
      track.onended = () => {
        setError("DEVICE_DISCONNECTED");
        finish();
      };
    }
    rec.start(1000);
    recRef.current = rec;
    timeRef.current = { startedAt: performance.now(), accumulated: 0 };
    setElapsedMs(0);
    setState("RECORDING");
    tickRef.current = setInterval(() => {
      const ms = elapsedNow();
      setElapsedMs(ms);
      if (ms >= maxDurationMs) finish();
    }, 250);
  }, [elapsedNow, finish, maxDurationMs, releaseDevices, revokeUrl]);

  const pause = useCallback(() => {
    const rec = recRef.current;
    if (rec?.state !== "recording") return;
    rec.pause();
    timeRef.current.accumulated = elapsedNow();
    timeRef.current.startedAt = 0;
    setState("PAUSED");
  }, [elapsedNow]);

  const resume = useCallback(() => {
    const rec = recRef.current;
    if (rec?.state !== "paused") return;
    rec.resume();
    timeRef.current.startedAt = performance.now();
    setState("RECORDING");
  }, []);

  /** 녹음 취소: 데이터를 버리고 장치를 닫는다 */
  const cancel = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") {
      rec.onstop = null;
      rec.stop();
    }
    chunksRef.current = [];
    releaseDevices();
    revokeUrl();
    setResult(null);
    setElapsedMs(0);
    setState("IDLE");
  }, [releaseDevices, revokeUrl]);

  // 화면을 떠나거나 컴포넌트가 사라지면 마이크·AudioContext·Object URL 정리
  useEffect(
    () => () => {
      const rec = recRef.current;
      if (rec && rec.state !== "inactive") {
        rec.onstop = null;
        rec.stop();
      }
      releaseDevices();
      revokeUrl();
    },
    [releaseDevices, revokeUrl],
  );

  // 녹음 중 새로고침·탭 닫기 경고(녹음 데이터는 저장되지 않음)
  useEffect(() => {
    if (state !== "RECORDING" && state !== "PAUSED") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [state]);

  return { state, error, elapsedMs, result, analyserRef, start, pause, resume, stop: finish, cancel };
}
