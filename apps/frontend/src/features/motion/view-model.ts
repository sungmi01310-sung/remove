import type { MotionSessionStatus } from "@remove/shared-types";
import type { AngleSample } from "@/types/domain";

/**
 * 실시간 운동 화면 공통 ViewModel.
 * PAUSED는 화면 상태일 뿐 DB MotionSessionStatus(CREATED/IN_PROGRESS/COMPLETED/FAILED/CANCELLED)에 추가하지 않는다.
 * 서버에는 일시정지 중에도 IN_PROGRESS로 남는다.
 */
export type MotionUiStatus = MotionSessionStatus | "PAUSED";

export type ConnectionState = "DEMO" | "CONNECTED" | "RECONNECTING" | "OFFLINE";

export interface LiveMotionViewModel {
  status: MotionUiStatus;
  /** 서버로 보낼 실제 상태(PAUSED → IN_PROGRESS) */
  serverStatus: MotionSessionStatus;
  elapsedMs: number;
  repetitions: number;
  targetRepetitions: number | null;
  currentSet: number;
  targetSets: number | null;
  currentAngle: number | null;
  targetAngle: number | null;
  startAngle: number | null;
  /** 최근 프레임 유효 비율 */
  validFrameRatio: number;
  connection: ConnectionState;
}

export const toServerStatus = (s: MotionUiStatus): MotionSessionStatus => (s === "PAUSED" ? "IN_PROGRESS" : s);

/**
 * 각도 시계열에서 반복 횟수 계산 (히스테리시스 상태 기계).
 * direction=DECREASING: 시작 각도 근처 → 목표 이하 도달 → 다시 시작 근처 복귀 = 1회.
 * 실제 엔진(STEP 09)도 같은 규칙을 사용할 예정이며, 여기서는 가상 데이터에 적용해 화면을 시연한다.
 */
export function countRepetitions(samples: AngleSample[], untilMs: number, cfg: { startAngle: number; targetAngle: number; hysteresis: number }): number {
  const decreasing = cfg.targetAngle < cfg.startAngle;
  const reached = (a: number) => (decreasing ? a <= cfg.targetAngle + cfg.hysteresis : a >= cfg.targetAngle - cfg.hysteresis);
  const returned = (a: number) => (decreasing ? a >= cfg.startAngle - cfg.hysteresis * 2 : a <= cfg.startAngle + cfg.hysteresis * 2);
  let phase: "rest" | "moved" = "rest";
  let reps = 0;
  for (const s of samples) {
    if (s.tMs > untilMs) break;
    if (s.angle == null) continue;
    if (phase === "rest" && reached(s.angle)) phase = "moved";
    else if (phase === "moved" && returned(s.angle)) {
      phase = "rest";
      reps += 1;
    }
  }
  return reps;
}

export function angleAt(samples: AngleSample[], ms: number): number | null {
  let last: AngleSample | undefined;
  for (const s of samples) {
    if (s.tMs > ms) break;
    last = s;
  }
  return last?.angle ?? null;
}

export function validRatioUntil(samples: AngleSample[], ms: number, windowMs = 3000): number {
  const win = samples.filter((s) => s.tMs <= ms && s.tMs > ms - windowMs);
  if (win.length === 0) return 1;
  return win.filter((s) => s.angle != null).length / win.length;
}
