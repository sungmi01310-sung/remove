"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { ConsentType, PoseSessionView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { poseApi, poseKeys } from "../api/pose-sessions.api";
import { consentMap, PoseConsentPanel } from "./pose-consent-panel";
import { PoseRecordingPanel } from "./pose-recording-panel";
import { PoseWorkbench } from "./pose-workbench";
import { PostureAnalysisRequest } from "./posture-analysis-request";
import { PostureResultsPanel } from "./posture-results-panel";
import { VIEW_LABEL } from "../constants/posture-labels";

const STATUS_LABEL: Record<PoseSessionView["status"], string> = { STARTING: "준비", RECORDING: "기록 중", COMPLETED: "완료", CANCELLED: "취소", FAILED: "중단" };

/**
 * 실시간 자세 인식 + 좌표 기록(실제 로그인 모드).
 * - 환자: 본인 동의를 직접 관리하고 기록한다.
 * - 치료사: 담당 환자의 동의 상태를 확인만 하고(대신 동의 불가), 동의가 있으면 환자를 기록한다.
 * 기관이 바뀌면(Membership 변경) 컴포넌트를 다시 만들어 이전 기관의 카메라·기록 상태를 남기지 않는다.
 */
export function PoseCaptureReal({ patientId }: { patientId?: string }) {
  const { membership } = useOrg();
  return <PoseCaptureInner key={membership?.id ?? "none"} patientId={patientId} />;
}

function PoseCaptureInner({ patientId }: { patientId?: string }) {
  const { orgId, membership } = useOrg();
  const qc = useQueryClient();
  const isTherapist = membership?.role === "THERAPIST";
  const subject = patientId ?? "me";
  const consents = useQuery({
    queryKey: poseKeys.consents(orgId, subject),
    queryFn: () => (patientId ? poseApi.patientConsents(patientId) : poseApi.myConsents()),
  });
  const sessions = useQuery({
    queryKey: poseKeys.sessions(orgId, subject),
    queryFn: () => (patientId ? poseApi.forPatient(patientId) : poseApi.mine()),
  });
  const [recordingActive, setRecordingActive] = useState(false);

  const change = useMutation({
    mutationFn: ({ type, grant }: { type: ConsentType; grant: boolean }) => (grant ? poseApi.grant(type) : poseApi.revoke(type)),
    onSuccess: (list) => qc.setQueryData(poseKeys.consents(orgId, subject), list),
    onError: () => toast.error("동의 상태를 변경하지 못했습니다."),
  });

  const status = consentMap(consents.data);
  const cameraAllowed = status.CAMERA === true && status.AI_PROCESSING === true;
  const canRecord = cameraAllowed && status.LANDMARK_DATA_STORAGE === true;
  const onSessionDone = useCallback(() => void qc.invalidateQueries({ queryKey: poseKeys.sessions(orgId, subject) }), [orgId, qc, subject]);

  if (consents.isError) return <Alert tone="danger" title="동의 상태를 불러오지 못했습니다." />;
  if (consents.isLoading) return <p className="text-sm text-ink-3">동의 상태 확인 중…</p>;

  return (
    <div className="flex flex-col gap-6">
      <Alert tone="info" title="이 화면의 좌표는 촬영·자세 인식 품질 확인용 기술 데이터입니다.">
        신체 상태를 진단하거나 운동 정확도·회복 정도를 평가하지 않습니다. 관절이 잘 보이지 않는 것은 촬영 환경 문제일 수 있으며 의학적 판단이 아닙니다.
      </Alert>
      <PoseConsentPanel
        status={status}
        editable={!isTherapist}
        // 기록 중에도 철회는 언제든 가능해야 한다(동의 버튼을 막지 않음)
        busy={change.isPending}
        onGrant={(type) => change.mutate({ type, grant: true })}
        onRevoke={(type) => change.mutate({ type, grant: false })}
      />
      <PoseWorkbench
        canStartCamera={cameraAllowed}
        blockedReason={cameraAllowed ? undefined : isTherapist ? "환자의 카메라 사용(A)·AI 처리(B) 동의가 있어야 카메라를 켤 수 있습니다." : "카메라 사용(A)과 AI 처리(B)에 동의하면 카메라를 켤 수 있습니다."}
        lockModel={recordingActive}
        recordingSlot={(ctx) => (
          <PoseRecordingPanel ctx={ctx} patientId={patientId} canRecord={canRecord} cameraAllowed={cameraAllowed} onActiveChange={setRecordingActive} onSessionDone={onSessionDone} />
        )}
      />
      <Panel title="최근 좌표 기록" description="저장된 기록의 메타데이터입니다. 성능 값은 기록한 브라우저가 보고한 값입니다.">
        {sessions.isError ? (
          <Alert tone="danger" title="기록 목록을 불러오지 못했습니다." />
        ) : !sessions.data?.length ? (
          <p className="text-sm text-ink-3">저장된 기록이 없습니다.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" data-testid="pose-session-list">
              <thead className="text-left text-ink-3">
                <tr>
                  <th className="py-2 pr-3 font-medium">시작</th>
                  <th className="py-2 pr-3 font-medium">상태</th>
                  <th className="py-2 pr-3 font-medium">모델</th>
                  <th className="py-2 pr-3 font-medium">실행</th>
                  <th className="py-2 pr-3 font-medium">저장 프레임</th>
                  <th className="py-2 pr-3 font-medium">평균 추론 FPS(클라이언트 보고)</th>
                  <th className="py-2 pr-3 font-medium">촬영 방향</th>
                  {isTherapist ? <th className="py-2 pr-3 font-medium">자세 분석</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sessions.data.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-3 tabular-nums">{s.startedAt ? formatDateTime(s.startedAt) : "—"}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={s.status === "COMPLETED" ? "success" : s.status === "RECORDING" ? "info" : "neutral"}>{STATUS_LABEL[s.status]}</Badge>
                    </td>
                    <td className="py-2 pr-3">{s.model.variant}</td>
                    <td className="py-2 pr-3">
                      {s.model.executionPath === "WORKER" ? "Worker" : "메인 스레드"} · {s.model.delegate}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{s.storedFrameCount}</td>
                    <td className="py-2 pr-3 tabular-nums">{s.clientStats ? s.clientStats.averageInferenceFps : "—"}</td>
                    <td className="py-2 pr-3">{VIEW_LABEL[s.captureView]}</td>
                    {isTherapist ? (
                      <td className="py-2 pr-3">
                        {s.status === "COMPLETED" && patientId ? <PostureAnalysisRequest patientId={patientId} motionSessionId={s.id} captureView={s.captureView} onDone={onSessionDone} /> : <span className="text-[12px] text-ink-3">—</span>}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <PostureResultsPanel patientId={patientId} isTherapist={isTherapist} />
    </div>
  );
}
