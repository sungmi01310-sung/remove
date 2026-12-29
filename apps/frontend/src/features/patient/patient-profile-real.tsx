"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Avatar } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { authKeys, careApi } from "@/features/auth/api/auth.api";
import { useAuthStore } from "@/stores/auth-store";

/** 실제 환자 프로필(GET /patients/me) — 본인 데이터만 반환된다 */
export function PatientProfileReal() {
  const user = useAuthStore((s) => s.user);
  const q = useQuery({ queryKey: authKeys.myPatient, queryFn: careApi.myPatientProfile });
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  if (q.isError) return <Alert tone="danger">프로필을 불러오지 못했습니다.</Alert>;
  return (
    <section className="flex flex-col gap-5 rounded-lg border border-line bg-surface p-6 sm:flex-row sm:items-center">
      <Avatar name={q.data.displayName} size="lg" />
      <dl className="grid flex-1 gap-4 sm:grid-cols-4">
        <div><dt className="text-[13px] text-ink-2">이름(가명)</dt><dd className="text-lg font-bold text-navy">{q.data.displayName}</dd></div>
        <div><dt className="text-[13px] text-ink-2">환자 코드</dt><dd className="font-mono text-[15px] text-ink">{q.data.patientCode}</dd></div>
        <div><dt className="text-[13px] text-ink-2">담당 치료사</dt><dd className="text-[15px] text-ink">{q.data.therapists.map((t) => t.displayName).join(", ") || "배정 전"}</dd></div>
        <div><dt className="text-[13px] text-ink-2">로그인 이메일</dt><dd className="text-[15px] text-ink">{user?.email}</dd></div>
      </dl>
    </section>
  );
}
