"use client";

/**
 * 카메라 수명주기 Hook.
 * - 사용자가 시작 버튼을 눌러야 권한을 요청한다(페이지 진입만으로 켜지 않음). 마이크는 요청하지 않는다(audio:false).
 * - 늦게 도착한 Stream(취소·화면 종료·다른 요청으로 대체됨)은 즉시 Track을 종료한다.
 * - 장치 전환 시 기존 Track을 먼저 정리해 Stream이 둘 이상 동시에 살아 있지 않게 한다.
 * - Track 종료(장치 분리 등)·devicechange를 감지한다. 언마운트 시 모든 Track을 종료한다.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export type CameraState = "IDLE" | "REQUESTING_PERMISSION" | "STREAMING" | "ERROR" | "STOPPED";

export interface CameraSettings {
  deviceId: string | null;
  width: number;
  height: number;
  frameRate: number | null;
  facingMode: string | null;
}

export interface CameraDevice {
  deviceId: string;
  label: string;
}

const MESSAGES: Record<string, string> = {
  NotAllowedError: "카메라 권한이 필요합니다. 브라우저 주소창의 카메라 권한을 허용해주세요.",
  SecurityError: "카메라 접근이 제한되었습니다. HTTPS 또는 localhost에서 실행해주세요.",
  NotFoundError: "연결된 카메라를 찾을 수 없습니다.",
  NotReadableError: "다른 프로그램에서 카메라를 사용 중일 수 있습니다.",
  OverconstrainedError: "선택한 카메라가 요청한 설정을 지원하지 않습니다. 다른 카메라를 선택해주세요.",
  AbortError: "카메라 연결을 다시 확인해주세요.",
  ENDED: "카메라 연결이 종료되었습니다.",
  UNSUPPORTED: "이 브라우저에서는 카메라를 사용할 수 없습니다.",
};

export function cameraErrorMessage(name: string): string {
  return MESSAGES[name] ?? "카메라 연결을 다시 확인해주세요.";
}

export function buildConstraints(deviceId: string | null, facingMode: "user" | "environment"): MediaStreamConstraints {
  return {
    audio: false,
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode }),
    },
  };
}

export function useCamera(videoRef: RefObject<HTMLVideoElement | null>) {
  const [state, setState] = useState<CameraState>("IDLE");
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [settings, setSettings] = useState<CameraSettings | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef(0);
  const mountedRef = useRef(true);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const list = await navigator.mediaDevices.enumerateDevices();
    // 권한 승인 전에는 label이 비어 있을 수 있다(브라우저 정책)
    const cams = list.filter((d) => d.kind === "videoinput").map((d, i) => ({ deviceId: d.deviceId, label: d.label || `카메라 ${i + 1}` }));
    if (mountedRef.current) setDevices(cams);
  }, []);

  const releaseStream = useCallback(() => {
    const s = streamRef.current;
    streamRef.current = null;
    s?.getTracks().forEach((t) => t.stop());
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.srcObject = null;
    }
  }, [videoRef]);

  const stop = useCallback(() => {
    requestRef.current++; // 진행 중 요청 무효화
    releaseStream();
    setSettings(null);
    setState((s) => (s === "IDLE" ? s : "STOPPED"));
  }, [releaseStream]);

  const start = useCallback(
    async (deviceId: string | null = null, facingMode: "user" | "environment" = "user") => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError({ code: "UNSUPPORTED", message: MESSAGES.UNSUPPORTED! });
        setState("ERROR");
        return false;
      }
      const req = ++requestRef.current;
      releaseStream(); // 기존 Track을 먼저 정리(중복 Stream 방지)
      setError(null);
      setState("REQUESTING_PERMISSION");
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(buildConstraints(deviceId, facingMode));
      } catch (e) {
        if (req !== requestRef.current || !mountedRef.current) return false;
        const name = e instanceof DOMException ? e.name : "AbortError";
        setError({ code: name, message: cameraErrorMessage(name) });
        setState("ERROR");
        return false;
      }
      if (req !== requestRef.current || !mountedRef.current) {
        // 늦게 도착한 Stream: 이미 취소·대체·종료됨
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", () => {
        if (streamRef.current !== stream) return;
        releaseStream();
        setSettings(null);
        setError({ code: "ENDED", message: MESSAGES.ENDED! });
        setState("STOPPED");
      });
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        v.muted = true;
        v.playsInline = true;
        await v.play().catch(() => undefined);
        if (v.readyState < 1) await new Promise<void>((r) => v.addEventListener("loadedmetadata", () => r(), { once: true }));
      }
      const s = track?.getSettings() ?? {};
      setSettings({
        deviceId: s.deviceId ?? deviceId,
        // 실제 전달받은 해상도(요청값이 아님)
        width: v?.videoWidth || s.width || 0,
        height: v?.videoHeight || s.height || 0,
        frameRate: s.frameRate ?? null,
        facingMode: s.facingMode ?? null,
      });
      setState("STREAMING");
      void refreshDevices();
      return true;
    },
    [refreshDevices, releaseStream, videoRef],
  );

  /** 권한 대기 중 사용자가 취소: 이후 도착하는 Stream은 버린다 */
  const cancelRequest = useCallback(() => {
    requestRef.current++;
    setState("IDLE");
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const request = requestRef;
    void refreshDevices();
    const onChange = () => void refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", onChange);
    return () => {
      mountedRef.current = false;
      navigator.mediaDevices?.removeEventListener?.("devicechange", onChange);
      // 진행 중 getUserMedia 결과를 무효화(늦게 도착한 스트림은 즉시 해제됨)
      request.current++;
      const s = streamRef.current;
      streamRef.current = null;
      s?.getTracks().forEach((t) => t.stop());
    };
  }, [refreshDevices]);

  return { state, error, devices, settings, start, stop, cancelRequest, streamRef };
}
