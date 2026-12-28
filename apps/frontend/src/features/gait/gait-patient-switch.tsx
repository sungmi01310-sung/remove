"use client";

import { useState } from "react";
import { Tabs } from "@/components/ui/tabs";
import type { GaitAnalysisDetail } from "@/types/domain";
import { GaitWorkspace } from "./gait-workspace";

/** 치료사용: 보행 기록이 있는 환자 간 전환 */
export function GaitPatientSwitch({ groups }: { groups: Array<{ patientId: string; label: string; analyses: GaitAnalysisDetail[] }> }) {
  const [pid, setPid] = useState(groups[0]?.patientId ?? "");
  return (
    <Tabs items={groups.map((g) => ({ id: g.patientId, label: g.label }))} value={pid} onValueChange={setPid} ariaLabel="환자 선택">
      {(id) => {
        const g = groups.find((x) => x.patientId === id);
        return g?.analyses[0] ? <GaitWorkspace key={id} current={g.analyses[0]} previous={g.analyses[1]} /> : null;
      }}
    </Tabs>
  );
}
