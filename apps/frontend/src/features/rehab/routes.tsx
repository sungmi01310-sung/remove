"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProgressReal } from "./patient/progress-real";
import { SessionReal } from "./patient/session-real";
import { PatientDetailReal } from "./therapist/patient-detail-real";
import { PlanBuilderReal } from "./therapist/plan-builder-real";
import { PlanDetailReal } from "./therapist/plan-detail-real";

/** 실제 모드 화면은 경로 파라미터를 클라이언트에서 읽는다(시연용 정적 파라미터와 분리, 실제 UUID 지원). */
const useParam = (k: string) => String(useParams<Record<string, string>>()[k] ?? "");

export function PatientDetailRoute() {
  return <PatientDetailReal patientId={useParam("id")} />;
}
export function PlanBuilderRoute() {
  return <PlanBuilderReal patientId={useParam("id")} />;
}
export function PlanDetailRoute() {
  return <PlanDetailReal planId={useParam("id")} />;
}
export function SessionRoute() {
  return <SessionReal sessionId={useParam("sessionId")} />;
}
/** useSearchParams를 쓰므로 Suspense 경계 안에서 렌더링 */
export function ProgressRoute() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" label="활동 기록 불러오는 중" />}>
      <ProgressReal />
    </Suspense>
  );
}
