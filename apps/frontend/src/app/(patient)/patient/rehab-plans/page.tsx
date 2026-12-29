import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { MyPlansReal } from "@/features/rehab/patient/my-plans-real";

export const metadata: Metadata = { title: "내 재활 프로그램" };

export default function MyRehabPlansPage() {
  return (
    <>
      <PageHeader title="내 재활 프로그램" description="현재·지난 프로그램과 치료사 안내사항입니다." />
      <ModeSwitch demo={<RealModeOnly feature="내 재활 프로그램" />} auth={<MyPlansReal />} />
    </>
  );
}
