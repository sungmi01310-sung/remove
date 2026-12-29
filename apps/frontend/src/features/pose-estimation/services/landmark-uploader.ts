/**
 * 좌표 배치 업로더(순차 전송·재시도).
 * - 한 번에 한 배치만 보낸다(순서 보장). 성공하면 큐에서 제거한다.
 * - 네트워크 오류·5xx·시간 초과: 지수 백오프로 최대 maxRetries회 재시도(같은 batchId → 서버가 replayed로 처리, 중복 저장 없음).
 * - 재시도 한도 초과: FAILED_RETRYABLE — 사용자가 다시 시도하거나 기록을 취소한다. 배치는 메모리에만 있고 브라우저 저장소에 남기지 않는다.
 * - 동의 없음·세션 종료·형식 오류·충돌(4xx): FATAL — 기록을 중단한다(재시도해도 결과가 같다).
 * 프레임마다 요청하지 않는다(배치 단위).
 */
import type { LandmarkBatchAccepted, LandmarkBatchRequest } from "@remove/shared-types";

export type UploaderState = "IDLE" | "SENDING" | "BACKOFF" | "FAILED_RETRYABLE" | "FATAL";

export interface UploadError {
  status: number | null;
  code: string;
}

export interface UploaderOptions {
  send: (batch: LandmarkBatchRequest) => Promise<LandmarkBatchAccepted>;
  maxRetries: number;
  baseDelayMs: number;
  onChange?: (u: LandmarkUploader) => void;
  /** 테스트용 타이머 주입 */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function classifyUploadError(e: unknown): "RETRY" | "FATAL" {
  const err = e as Partial<UploadError>;
  if (err.status === null || err.status === undefined) return "RETRY"; // 네트워크·시간 초과
  if (err.status === 408 || err.status === 429 || err.status >= 500) return "RETRY";
  return "FATAL";
}

export class LandmarkUploader {
  state: UploaderState = "IDLE";
  sentBatches = 0;
  sentBytes = 0;
  replayed = 0;
  lastError: UploadError | null = null;
  serverStoredFrames = 0;
  private running = false;
  private stopped = false;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly queue: LandmarkBatchRequest[],
    private readonly opts: UploaderOptions,
  ) {
    this.sleep = opts.sleep ?? defaultSleep;
  }

  get pendingCount() {
    return this.queue.length;
  }

  private emit() {
    this.opts.onChange?.(this);
  }

  /** 큐에 배치가 있으면 전송을 시작(이미 진행 중이면 무시) */
  kick(): Promise<void> {
    if (this.running || this.stopped || this.state === "FATAL" || this.state === "FAILED_RETRYABLE") return Promise.resolve();
    return this.drain();
  }

  /** FAILED_RETRYABLE 상태에서 사용자가 다시 시도 */
  retry(): Promise<void> {
    if (this.state !== "FAILED_RETRYABLE") return Promise.resolve();
    this.state = "IDLE";
    this.lastError = null;
    return this.kick();
  }

  /** 취소·동의 철회·언마운트: 진행 중 루프를 멈추고 큐를 비운다 */
  stop() {
    this.stopped = true;
    this.queue.length = 0;
  }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (!this.stopped && this.queue.length > 0) {
        const batch = this.queue[0]!;
        let attempt = 0;
        for (;;) {
          if (this.stopped) return;
          this.state = "SENDING";
          this.emit();
          try {
            const res = await this.opts.send(batch);
            if (this.stopped) return;
            this.queue.shift();
            this.sentBatches++;
            this.sentBytes += JSON.stringify(batch).length;
            if (res.replayed) this.replayed++;
            this.serverStoredFrames = res.storedFrameCount;
            this.lastError = null;
            break;
          } catch (e) {
            const err = e as Partial<UploadError>;
            this.lastError = { status: err.status ?? null, code: typeof err.code === "string" ? err.code : "UNKNOWN" };
            if (classifyUploadError(e) === "FATAL") {
              this.state = "FATAL";
              this.emit();
              return;
            }
            if (attempt >= this.opts.maxRetries) {
              this.state = "FAILED_RETRYABLE";
              this.emit();
              return;
            }
            this.state = "BACKOFF";
            this.emit();
            await this.sleep(this.opts.baseDelayMs * 2 ** attempt);
            attempt++;
          }
        }
      }
      if (!this.stopped) this.state = "IDLE";
      this.emit();
    } finally {
      this.running = false;
    }
  }

  /** 큐가 빌 때까지(또는 실패할 때까지) 대기 */
  async flushAll(): Promise<boolean> {
    for (let i = 0; i < 10_000; i++) {
      if (this.stopped) return false;
      if (this.state === "FATAL" || this.state === "FAILED_RETRYABLE") return false;
      if (this.queue.length === 0 && !this.running) return true;
      if (!this.running) void this.kick();
      await this.sleep(50);
    }
    return false;
  }
}
