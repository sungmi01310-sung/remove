"use client";

import type { ReactNode } from "react";
import { DatasetCapture, devCaptureEnabled } from "./dataset-capture";

/** 환경 플래그가 없으면 수집 도구를 렌더링하지 않는다(운영 빌드에서 비활성) */
export function DatasetCaptureRoute({ fallback }: { fallback: ReactNode }) {
  return devCaptureEnabled() ? <DatasetCapture /> : <>{fallback}</>;
}
