"use client";

import { useParams } from "next/navigation";
import { TherapistLiveMonitor } from "./therapist-live-monitor";

/** 담당 치료사 실시간 확인(경로의 환자 ID — 권한은 서버가 담당 관계·동의로 판단) */
export function TherapistLiveRoute() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  return <TherapistLiveMonitor patientId={id} />;
}
