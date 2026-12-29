/**
 * 프레임 스케줄러(순수 로직, 시간 주입 가능).
 * - 같은 영상 프레임(mediaTime) 중복 추론 금지
 * - 동시에 1프레임만 처리: 추론 중 도착한 프레임은 버린다(대기열 없음 → 항상 최신 프레임 우선)
 * - 최대 추론 FPS 제한
 * - detectForVideo용 timestamp를 단조 증가로 보장(카메라 전환·영상 시간 재설정에도 감소하지 않음)
 * 입력 FPS / 추론 FPS / 렌더 FPS / 기록 FPS를 구분해 집계한다.
 */
export interface SchedulerStats {
  inputFrames: number;
  inferredFrames: number;
  droppedBusy: number;
  skippedDuplicate: number;
  throttled: number;
}

export class FrameScheduler {
  private busy = false;
  private lastMediaTime: number | null = null;
  private lastStartAt = -Infinity;
  private lastTimestamp = 0;
  private generation = 0;
  readonly stats: SchedulerStats = { inputFrames: 0, inferredFrames: 0, droppedBusy: 0, skippedDuplicate: 0, throttled: 0 };

  constructor(private maxFps: number) {}

  setMaxFps(fps: number) {
    this.maxFps = fps;
  }

  /** 새 영상 프레임 도착 시 호출. 처리해야 하면 토큰(세대 번호)을, 아니면 null 반환 */
  offer(mediaTimeMs: number | null, nowMs: number): number | null {
    this.stats.inputFrames++;
    if (mediaTimeMs !== null && this.lastMediaTime !== null && mediaTimeMs === this.lastMediaTime) {
      this.stats.skippedDuplicate++;
      return null;
    }
    if (this.busy) {
      this.stats.droppedBusy++;
      return null;
    }
    if (nowMs - this.lastStartAt < 1000 / this.maxFps - 0.5) {
      this.stats.throttled++;
      return null;
    }
    this.busy = true;
    this.lastStartAt = nowMs;
    if (mediaTimeMs !== null) this.lastMediaTime = mediaTimeMs;
    return this.generation;
  }

  /** detectForVideo에 넘길 단조 증가 timestamp(ms, 정수) */
  nextTimestamp(nowMs: number): number {
    const t = Math.max(Math.floor(nowMs), this.lastTimestamp + 1);
    this.lastTimestamp = t;
    return t;
  }

  /** 추론 완료. 세대가 바뀐 뒤(정지·카메라 전환) 도착한 결과면 false → 결과를 버린다 */
  complete(token: number): boolean {
    this.busy = false;
    if (token !== this.generation) return false;
    this.stats.inferredFrames++;
    return true;
  }

  /** 카메라 전환·정지: 진행 중 결과를 무효화하고 중복 판정 기준을 초기화(timestamp 단조성은 유지) */
  reset() {
    this.generation++;
    this.busy = false;
    this.lastMediaTime = null;
    this.lastStartAt = -Infinity;
  }
}
