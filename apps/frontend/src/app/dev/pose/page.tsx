import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PoseDevCheck } from "@/features/pose-estimation/components/pose-dev-check";

export const metadata: Metadata = { title: "Pose 엔진 점검(개발용)" };

/**
 * 개발·테스트 전용 Pose 엔진 점검 화면(STEP 08). production 빌드에서는 404.
 * 로컬 미리보기만 하며 좌표를 저장·전송하지 않는다. 실제 환자 화면은 /patient/analysis/pose.
 */
export default function PoseDevPage() {
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_ENABLE_POSE_DEV_PAGE !== "true") notFound();
  return (
    <main id="main" className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col gap-4 px-4 py-8">
      <header>
        <h1 className="text-2xl font-bold text-navy">Pose 엔진 점검 (개발용)</h1>
        <p className="mt-1 text-sm text-ink-2">실제 MediaPipe Pose Landmarker 추론 확인용 화면입니다. 좌표를 저장하거나 서버로 보내지 않습니다.</p>
      </header>
      <PoseDevCheck />
    </main>
  );
}
