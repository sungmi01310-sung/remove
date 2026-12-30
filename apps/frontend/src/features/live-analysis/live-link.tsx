"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

/** 운동 동작 분석 화면 → 실시간 확인 화면 링크(STEP 13) */
export function TherapistLiveLink() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  if (!id) return null;
  return (
    <p className="mb-4 text-[13px]">
      <Link href={`/therapist/patients/${id}/live`} className="font-semibold text-primary hover:underline" data-testid="therapist-live-link">
        실시간 운동 확인(환자 동의 시) →
      </Link>
    </p>
  );
}
