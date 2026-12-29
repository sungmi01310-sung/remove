import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { ExerciseLibraryReal } from "@/features/rehab/therapist/exercise-library-real";

export const metadata: Metadata = { title: "운동 라이브러리" };

export default function ExerciseLibraryPage() {
  return (
    <>
      <PageHeader title="운동 라이브러리" description="기관 운동 콘텐츠입니다. 분류는 콘텐츠 정리용이며 질환에 맞춘 자동 추천을 하지 않습니다. 모든 데모 콘텐츠는 합성 예시입니다." />
      <ModeSwitch demo={<RealModeOnly feature="운동 라이브러리" />} auth={<ExerciseLibraryReal />} />
    </>
  );
}
