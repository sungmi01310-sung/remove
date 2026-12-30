import { ModeSwitch } from "@/components/layout/shell-mode";
import { ClassificationModelsPanel } from "@/features/exercise-classification/models-panel";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "모델 버전 관리" };
const ORIGIN = { THIRD_PARTY_PRETRAINED: "외부 사전학습", EXTERNAL_API: "외부 API", SELF_TRAINED: "자체 학습" } as const;

async function DemoModelsPage() {
  const models = await repositories.admin.models();
  return (
    <>
      <PageHeader title="모델 버전 관리" description="서비스에서 사용할 AI 모델의 버전과 평가 기록입니다." badges={<DemoBadge />} />
      <Alert tone="info" className="mb-5" title="평가 수치를 표시하지 않습니다">아직 실험이 수행되지 않았으므로 모든 모델은 “미평가”입니다. 정확도·성능 수치는 실제 평가(docs/09) 후에만 기록합니다.</Alert>
      <div role="region" aria-label="모델 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[960px] text-left text-sm">
          <caption className="sr-only">모델 버전 목록</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">모델명</th><th scope="col" className="px-4 py-2.5">유형</th><th scope="col" className="px-4 py-2.5">버전</th><th scope="col" className="px-4 py-2.5">제공자</th><th scope="col" className="px-4 py-2.5">등록 상태</th><th scope="col" className="px-4 py-2.5">평가 여부</th><th scope="col" className="px-4 py-2.5">실행 정보</th></tr></thead>
          <tbody className="divide-y divide-line">
            {models.map((m) => (
              <tr key={m.id}>
                <td className="px-4 py-3 font-semibold text-ink">{m.name}<span className="block text-[12px] font-normal text-ink-2">연동 {m.plannedStep}</span></td>
                <td className="px-4 py-3 font-mono text-[12.5px]">{m.modelType}</td>
                <td className="px-4 py-3 font-mono text-[12.5px] text-ink-2">{m.version}</td>
                <td className="px-4 py-3">{m.provider}<span className="block text-[12px] text-ink-2">{ORIGIN[m.origin]}</span></td>
                <td className="px-4 py-3"><StatusBadge kind="model" status={m.status} /></td>
                <td className="px-4 py-3">{m.evaluationCount === 0 ? <Badge icon={<span aria-hidden>–</span>}>미평가</Badge> : <Badge tone="info">평가 {m.evaluationCount}건</Badge>}</td>
                <td className="px-4 py-3 text-ink-2">{m.runtime}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: STEP 11 운동 분류 모델 레지스트리·실제 평가 산출물(개인정보 없음) */
export default function ModelsPage() {
  return (
    <ModeSwitch
      demo={<DemoModelsPage />}
      auth={
        <>
          <PageHeader title="모델 버전 관리" description="자체 학습한 운동 종류 분류 모델의 버전·검증 상태·실제 평가 결과입니다. 모델 파일은 제공하지 않습니다." />
          <ClassificationModelsPanel />
          <div className="mt-6">
            <PendingFeature title="그 밖의 AI 모델" step="STEP 20" description="다른 AI 기능의 모델 등록·평가 기록은 해당 기능 구현 후에만 기록합니다." />
          </div>
        </>
      }
    />
  );
}
