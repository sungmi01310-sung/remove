/** AI 서버와 관계없는 작업(리포트 PDF 등)의 분류된 실패. 재시도할 수 있는지 함께 알린다. */
export class JobError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
    this.name = 'JobError';
  }
}
