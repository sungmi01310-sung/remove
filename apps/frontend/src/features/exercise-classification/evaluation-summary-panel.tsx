"use client";

import { useQuery } from "@tanstack/react-query";
import type { AiEvaluationItem } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { classificationApi, classificationKeys } from "./api";

const DATA_LABEL: Record<string, string> = {
  SYNTHETIC: "합성 데이터",
  PUBLIC_LICENSED: "공개 데이터(사람)",
  TTS_GENERATED: "합성 음성",
  MANUAL_FIXTURE: "공식 예제 사진",
};

const show = (v: number, unit: string) => `${v.toLocaleString("ko-KR", { maximumFractionDigits: 3 })}${unit === "°" ? unit : unit ? ` ${unit}` : ""}`;

/** STEP 20 평가 결과. 값은 서버가 결과 파일에서 만들어 보낸다. 실행하지 않은 평가는 이유만 표시한다. */
export function EvaluationSummaryPanel() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: classificationKeys.evaluations(orgId), queryFn: classificationApi.evaluations, retry: false });
  if (q.isError) return <Alert tone="danger" title="평가 결과를 불러오지 못했습니다(AI 서버 연결 확인)." />;
  if (!q.data) return <p className="text-sm text-ink-3">평가 결과 불러오는 중…</p>;
  return (
    <Panel title="AI 기능별 평가 결과" description="평가 도구가 저장한 결과 파일의 값입니다. 합성 데이터 결과는 실제 환자에서의 정확도가 아닙니다.">
      <div className="overflow-x-auto" role="region" aria-label="AI 기능별 평가 결과 표" tabIndex={0}>
        <table className="w-full min-w-[860px] text-left text-[13px]" data-testid="evaluation-summary">
          <thead className="text-ink-3">
            <tr>
              {["기능", "지표", "결과", "비교 기준", "데이터", "표본 수", "측정일"].map((h) => (
                <th key={h} scope="col" className="py-2 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {q.data.items.map((i) => (
              <ItemRow key={`${i.runId}-${i.label}`} item={i} />
            ))}
            {q.data.notRun.map((n) => (
              <tr key={`${n.area}-${n.label}`}>
                <td className="py-2 pr-3">{n.area}</td>
                <td className="py-2 pr-3">{n.label}</td>
                <td className="py-2 pr-3">
                  <Badge tone="neutral">미평가</Badge>
                </td>
                <td className="py-2 pr-3 text-ink-3" colSpan={4}>
                  {n.reason}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function ItemRow({ item: i }: { item: AiEvaluationItem }) {
  return (
    <tr>
      <td className="py-2 pr-3">{i.area}</td>
      <td className="py-2 pr-3">
        {i.label} <span className="text-ink-3">({i.betterIs === "HIGHER" ? "높을수록 좋음" : "낮을수록 좋음"})</span>
      </td>
      <td className="py-2 pr-3 font-semibold tabular-nums">{show(i.value, i.unit)}</td>
      <td className="py-2 pr-3 tabular-nums text-ink-2">{i.baseline ? `${i.baseline.label} ${show(i.baseline.value, i.unit)}` : "—"}</td>
      <td className="py-2 pr-3">{i.dataType ? (DATA_LABEL[i.dataType] ?? i.dataType) : "입력 내용과 무관"}</td>
      <td className="py-2 pr-3 tabular-nums">{i.sampleCount?.toLocaleString("ko-KR") ?? "—"}</td>
      <td className="py-2 pr-3 tabular-nums">{i.measuredAt.slice(0, 10)}</td>
    </tr>
  );
}
