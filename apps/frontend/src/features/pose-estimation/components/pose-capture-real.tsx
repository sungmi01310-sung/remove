"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { ClassificationRequest } from "@/features/exercise-classification/classification-request";
import { ClassificationResultsPanel } from "@/features/exercise-classification/classification-results-panel";
import { classificationApi, classificationKeys } from "@/features/exercise-classification/api";
import { GaitAnalysisRequest } from "@/features/gait-analysis/gait-analysis-request";
import { GaitResultsPanel } from "@/features/gait-analysis/gait-results-panel";
import { GAIT_LANDMARKS, GaitLiveStatus, GaitSetup, type GaitProtocol } from "@/features/gait-analysis/gait-setup";
import { DIRECTION_LABEL } from "@/features/gait-analysis/labels";
import { exerciseApi, exerciseKeys } from "../api/exercise.api";
import { EXERCISE_LABEL, SIDE_LABEL } from "../constants/exercise-labels";
import { ExerciseAnalysisRequest } from "./exercise-analysis-request";
import { ExerciseLiveAngle } from "./exercise-live-angle";
import { ExerciseResultsPanel } from "./exercise-results-panel";
import { ExerciseSetup, resolveSelection, type ExerciseSelection } from "./exercise-setup";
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
import { LiveAnalysisPanel } from "@/features/live-analysis/live-analysis-panel";
import type { PoseFrameRecord } from "@remove/shared-types";

const STATUS_LABEL: Record<PoseSessionView["status"], string> = { STARTING: "준비", RECORDING: "기록 중", COMPLETED: "완료", CANCELLED: "취소", FAILED: "중단" };

/**
 * 실시간 자세 인식 + 좌표 기록(실제 로그인 모드).
 * - 환자: 본인 동의를 직접 관리하고 기록한다.
 * - 치료사: 담당 환자의 동의 상태를 확인만 하고(대신 동의 불가), 동의가 있으면 환자를 기록한다.
 * 기관이 바뀌면(Membership 변경) 컴포넌트를 다시 만들어 이전 기관의 카메라·기록 상태를 남기지 않는다.
 */
export type PoseCaptureMode = "posture" | "exercise" | "classify" | "gait";

export function PoseCaptureReal({ patientId, mode = "posture" }: { patientId?: string; mode?: PoseCaptureMode }) {
  const { membership } = useOrg();
  return <PoseCaptureInner key={membership?.id ?? "none"} patientId={patientId} mode={mode} />;
}

function PoseCaptureInner({ patientId, mode }: { patientId?: string; mode: PoseCaptureMode }) {
  const exerciseMode = mode === "exercise";
  // STEP 11: 운동을 고르지 않고 기록 → 서버 학습 모델이 운동 종류를 추정(치료사 확인 필요)
  const classifyMode = mode === "classify";
  // STEP 12: 보행 촬영 — 촬영 프로토콜(측면·진행 방향·보행 모드)을 세션에 저장하고 서버 보행 엔진으로 분석
  const gaitMode = mode === "gait";
  const [gaitProtocol, setGaitProtocol] = useState<GaitProtocol>({ captureView: "LEFT_SIDE", walkingDirection: "IMAGE_RIGHT_TO_LEFT", walkingMode: "OVERGROUND" });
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
  // STEP 13 실시간 분석: 기록 중인 세션 ID와 프레임 전달 통로(패널이 등록 — 렌더 중 Ref를 읽지 않음)
  const [recordingSessionId, setRecordingSessionId] = useState<string | null>(null);
  const liveTapRef = useRef<((f: PoseFrameRecord) => void) | null>(null);
  const registerLiveTap = useCallback((fn: ((f: PoseFrameRecord) => void) | null) => {
    liveTapRef.current = fn;
  }, []);
  const onRecordedFrame = useCallback((f: PoseFrameRecord) => liveTapRef.current?.(f), []);
  // STEP 10: 운동 촬영 모드 — 서버 카탈로그(사용 중 분석 정의가 지원하는 조합)에서 운동·측면·촬영 방향 선택
  const catalog = useQuery({ queryKey: exerciseKeys.catalog(orgId), queryFn: exerciseApi.catalog, enabled: exerciseMode });
  const [exerciseSel, setExerciseSel] = useState<Partial<ExerciseSelection>>({});
  const resolved = exerciseMode && catalog.data ? resolveSelection(catalog.data, exerciseSel) : null;
  // 분류 모델 상태(치료사만 조회 가능 — 개인정보 없는 모델 정보). 사용 불가면 요청 버튼 대신 안내
  const models = useQuery({ queryKey: classificationKeys.models(orgId), queryFn: classificationApi.models, enabled: classifyMode && isTherapist, retry: false });
  const modelBlocked = !classifyMode || !isTherapist ? null : models.isError ? "모델 상태를 확인할 수 없습니다" : models.data && !models.data.available ? `모델 사용 불가(${models.data.unavailableReason ?? "MODEL_UNAVAILABLE"}) — 운동을 직접 선택하세요` : null;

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
        liveItems={exerciseMode}
      />
      {exerciseMode ? (
        catalog.isError ? (
          <Alert tone="danger" title="지원 운동 목록을 불러오지 못했습니다." />
        ) : catalog.data ? (
          <ExerciseSetup catalog={catalog.data} value={exerciseSel} onChange={setExerciseSel} disabled={recordingActive} />
        ) : (
          <p className="text-sm text-ink-3">지원 운동 목록 확인 중…</p>
        )
      ) : null}
      {gaitMode ? <GaitSetup value={gaitProtocol} onChange={setGaitProtocol} disabled={recordingActive} /> : null}
      <PoseWorkbench
        highlightJoints={gaitMode ? GAIT_LANDMARKS : resolved?.landmarks}
        canStartCamera={cameraAllowed}
        blockedReason={cameraAllowed ? undefined : isTherapist ? "환자의 카메라 사용(A)·AI 처리(B) 동의가 있어야 카메라를 켤 수 있습니다." : "카메라 사용(A)과 AI 처리(B)에 동의하면 카메라를 켤 수 있습니다."}
        lockModel={recordingActive}
        recordingSlot={(ctx) => (
          <>
            {exerciseMode ? <ExerciseLiveAngle live={ctx.live} item={resolved?.item ?? null} landmarks={resolved?.landmarks ?? null} /> : null}
            {gaitMode ? <GaitLiveStatus live={ctx.live} inferenceFps={ctx.cameraLive ? ctx.perf().inferenceFps : null} protocol={gaitProtocol} /> : null}
            <PoseRecordingPanel
              ctx={ctx}
              patientId={patientId}
              canRecord={canRecord}
              cameraAllowed={cameraAllowed}
              onActiveChange={setRecordingActive}
              onSessionDone={onSessionDone}
              exerciseMode={exerciseMode}
              exercise={resolved?.selection ?? null}
              gait={gaitMode ? gaitProtocol : null}
              onRecordingSession={exerciseMode ? setRecordingSessionId : undefined}
              onRecordedFrame={exerciseMode ? onRecordedFrame : undefined}
            />
            {exerciseMode ? <LiveAnalysisPanel recordingSessionId={recordingSessionId} remoteConsent={status.LIVE_REMOTE_ANALYSIS === true} monitoringConsent={status.LIVE_THERAPIST_MONITORING === true} registerTap={registerLiveTap} /> : null}
          </>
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
                  {exerciseMode ? <th className="py-2 pr-3 font-medium">운동 · 측면</th> : null}
                  {gaitMode ? <th className="py-2 pr-3 font-medium">진행 방향</th> : null}
                  {isTherapist ? <th className="py-2 pr-3 font-medium">{exerciseMode ? "동작 분석" : classifyMode ? "AI 운동 인식" : gaitMode ? "보행 분석" : "자세 분석"}</th> : null}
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
                    {exerciseMode ? <td className="py-2 pr-3">{s.exerciseTemplateId && s.analyzedBodySide ? `${exerciseName(catalog.data, s.exerciseTemplateId)} · ${SIDE_LABEL[s.analyzedBodySide]}` : "—"}</td> : null}
                    {gaitMode ? <td className="py-2 pr-3">{s.walkingDirection ? DIRECTION_LABEL[s.walkingDirection].split("(")[0] : "—"}</td> : null}
                    {isTherapist && gaitMode ? (
                      <td className="py-2 pr-3">
                        {s.status === "COMPLETED" && patientId && s.walkingDirection ? <GaitAnalysisRequest patientId={patientId} motionSessionId={s.id} onDone={onSessionDone} /> : <span className="text-[12px] text-ink-3">{s.walkingDirection ? "—" : "보행 기록 아님"}</span>}
                      </td>
                    ) : null}
                    {isTherapist && exerciseMode ? (
                      <td className="py-2 pr-3">
                        {s.status === "COMPLETED" && patientId && s.exerciseTemplateId && s.analyzedBodySide ? <ExerciseAnalysisRequest patientId={patientId} motionSessionId={s.id} onDone={onSessionDone} /> : <span className="text-[12px] text-ink-3">{s.exerciseTemplateId ? "—" : "운동 미지정"}</span>}
                      </td>
                    ) : null}
                    {isTherapist && classifyMode ? (
                      <td className="py-2 pr-3">
                        {s.status === "COMPLETED" && patientId ? <ClassificationRequest patientId={patientId} motionSessionId={s.id} disabledReason={modelBlocked} onDone={onSessionDone} /> : <span className="text-[12px] text-ink-3">—</span>}
                      </td>
                    ) : null}
                    {isTherapist && !exerciseMode && !classifyMode && !gaitMode ? (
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
      {classifyMode && modelBlocked && models.data ? <Alert tone="warning" title="AI 운동 인식 모델을 사용할 수 없습니다.">{modelBlocked}. 기존 운동 동작 분석(운동 직접 선택)은 그대로 사용할 수 있습니다.</Alert> : null}
      {exerciseMode ? <ExerciseResultsPanel patientId={patientId} isTherapist={isTherapist} /> : classifyMode ? <ClassificationResultsPanel patientId={patientId} isTherapist={isTherapist} /> : gaitMode ? <GaitResultsPanel patientId={patientId} isTherapist={isTherapist} /> : <PostureResultsPanel patientId={patientId} isTherapist={isTherapist} />}
    </div>
  );
}

function exerciseName(catalog: { exerciseTemplateId: string; exerciseName: string; exerciseType: keyof typeof EXERCISE_LABEL }[] | undefined, id: string): string {
  const c = catalog?.find((x) => x.exerciseTemplateId === id);
  return c ? c.exerciseName : "운동(목록 외)";
}
