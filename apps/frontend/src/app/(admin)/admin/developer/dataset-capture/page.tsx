import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { Alert } from "@/components/ui/alert";
import { DatasetCaptureRoute } from "@/features/exercise-classification/dataset-capture-route";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "개발용 학습 데이터 수집" };

/** STEP 11: 개발자 전용(ADMIN + NEXT_PUBLIC_ENABLE_DEV_DATASET_CAPTURE=1). 환자 기록 화면과 분리, 서버 전송 없음 */
export default function DatasetCapturePage() {
  return (
    <>
      <PageHeader title="개발용 학습 데이터 수집" description="동의받은 개발 참여자의 MediaPipe 좌표를 로컬 파일로 저장합니다(서버 전송 없음)." />
      <ModeSwitch demo={<RealModeOnly feature="개발용 학습 데이터 수집" />} auth={<DatasetCaptureRoute fallback={<Alert tone="info" title="개발 환경에서만 사용할 수 있습니다.">NEXT_PUBLIC_ENABLE_DEV_DATASET_CAPTURE=1로 빌드한 개발 환경에서만 표시됩니다.</Alert>} />} />
    </>
  );
}
