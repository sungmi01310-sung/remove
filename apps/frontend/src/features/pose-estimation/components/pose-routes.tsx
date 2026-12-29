"use client";

import { useParams } from "next/navigation";
import { PoseCaptureReal } from "./pose-capture-real";

/** 환자 본인 */
export function PatientPoseRoute() {
  return <PoseCaptureReal />;
}

/** 치료사: 경로의 환자 ID(클라이언트에서 읽어 실제 UUID 지원) */
export function TherapistPoseRoute() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  return <PoseCaptureReal patientId={id} />;
}
