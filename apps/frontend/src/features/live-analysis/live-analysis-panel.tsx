"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { LiveSessionSummary, PoseFrameRecord } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { liveApi, liveKeys } from "./api";
import { ERROR_TEXT, STAGE_LABEL } from "./labels";
import { useLiveStore } from "./live-store";
import { LiveStatusView } from "./live-status";
import { useLiveSocket } from "./use-live-socket";

/**
 * 환자(또는 기록 중인 치료사)의 실시간 잠정 분석 패널(STEP 13).
 * - 원격 분석 동의(E)가 없으면 브라우저 미리보기만 동작하고 좌표를 서버로 보내지 않는다
 * - 기존 STEP 08 좌표 기록(배치 저장)을 대체하지 않는다: 기록 중일 때만 같은 프레임을 실시간 분석에도 보낸다
 * - 표시 값은 실시간 잠정 결과이며, 확정 결과는 기록 종료 후 치료사가 요청하는 STEP 10 분석이다
 * - 이 화면은 응급 감시·의료 안전 서비스가 아니다
 */
export function LiveAnalysisPanel({
  recordingSessionId,
  remoteConsent,
  monitoringConsent,
  registerTap,
}: {
  /** 진행 중인 POSE_CAPTURE 기록 ID(기록 중이 아니면 null) */
  recordingSessionId: string | null;
  remoteConsent: boolean;
  monitoringConsent: boolean;
  registerTap: (fn: ((f: PoseFrameRecord) => void) | null) => void;
}) {
  const { orgId } = useOrg();
  const [enabled, setEnabled] = useState(false);
  const [liveSessionId, setLiveSessionId] = useState<string | null>(null);
  const [summary, setSummary] = useState<LiveSessionSummary | null>(null);
  const [paused, setPaused] = useState(false);
  const activeRecordingRef = useRef<string | null>(null);
  const connected = Boolean(liveSessionId && recordingSessionId && enabled && remoteConsent);
  const controls = useLiveSocket(connected ? liveSessionId : null, "WRITER");
  const error = useLiveStore((s) => s.error);
  const ended = useLiveStore((s) => s.ended);

  const create = useMutation({
    mutationFn: (motionSessionId: string) => liveApi.create(motionSessionId),
    onSuccess: (v) => {
      setLiveSessionId(v.id);
      setSummary(null);
    },
  });
  const stop = useMutation({ mutationFn: (id: string) => liveApi.stop(id), onSuccess: (s) => setSummary(s) });
  const summaryQuery = useQuery({ queryKey: liveKeys.summary(orgId, summary?.id ?? "none"), queryFn: () => liveApi.summary(summary!.id), enabled: Boolean(summary), refetchInterval: 10_000 });
  const shown = summaryQuery.data ?? summary;

  // 기록이 시작되면(동의·사용자 선택이 있을 때만) 실시간 세션 생성
  useEffect(() => {
    if (!recordingSessionId || !enabled || !remoteConsent || create.isPending) return;
    if (activeRecordingRef.current === recordingSessionId) return;
    activeRecordingRef.current = recordingSessionId;
    create.mutate(recordingSessionId);
  }, [create, enabled, recordingSessionId, remoteConsent]);

  // 기록이 끝나면 실시간 세션 종료(잠정 요약 저장)
  useEffect(() => {
    if (recordingSessionId || !liveSessionId || !activeRecordingRef.current) return;
    activeRecordingRef.current = null;
    stop.mutate(liveSessionId);
    setLiveSessionId(null);
  }, [liveSessionId, recordingSessionId, stop]);

  // 기록 패널의 프레임을 이 Hook으로 연결(연결 중일 때만)
  useEffect(() => {
    registerTap(connected ? controls.offer : null);
    return () => registerTap(null);
  }, [connected, controls.offer, registerTap]);

  return (
    <Panel
      title="실시간 분석(잠정)"
      description="기록 중인 관절 좌표(숫자)를 서버로 보내 관절 각도·반복을 실시간으로 잠정 계산합니다. 영상은 전송하지 않습니다."
      meta={<Badge tone="neutral">잠정 결과 — 확정 분석과 다를 수 있음</Badge>}
    >
      <div className="flex flex-col gap-4 p-5" data-testid="live-panel">
        {!remoteConsent ? (
          <Alert tone="info" title="실시간 원격 분석(E)에 동의하지 않아 브라우저 미리보기만 동작합니다." >
            좌표는 서버로 전송되지 않습니다. 동의 항목에서 (E)에 동의하면 기록 중 실시간 잠정 분석을 사용할 수 있습니다.
          </Alert>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant={enabled ? "secondary" : "primary"} onClick={() => setEnabled((v) => !v)} data-testid="live-toggle">
              {enabled ? "실시간 분석 끄기" : "실시간 분석 켜기"}
            </Button>
            {connected ? (
              <Button
                size="sm"
                variant="secondary"
                data-testid="live-pause"
                onClick={async () => {
                  if (paused) await controls.resume();
                  else await controls.pause();
                  setPaused(!paused);
                }}
              >
                {paused ? "측정 다시 시작" : "측정 일시정지"}
              </Button>
            ) : null}
            <span className="text-[13px] text-ink-2">{enabled ? (recordingSessionId ? "기록 중 — 실시간 분석 연결" : "기록을 시작하면 실시간 분석이 연결됩니다.") : "꺼짐"}</span>
            <Badge tone={monitoringConsent ? "info" : "neutral"}>{monitoringConsent ? "담당 치료사 실시간 확인 허용(F)" : "치료사 실시간 확인 안 함"}</Badge>
          </div>
        )}
        {create.isError ? <Alert tone="danger" title="실시간 분석 세션을 만들지 못했습니다." /> : null}
        {error ? <Alert tone="warning" title={ERROR_TEXT[error] ?? `실시간 분석 오류(${error})`} /> : null}
        {ended && !summary ? <Alert tone="info" title="실시간 세션이 종료되었습니다." /> : null}
        {connected || liveSessionId ? <LiveStatusView showNetwork /> : null}
        {shown ? <LiveSummaryCard s={shown} /> : null}
        <p className="text-[12px] text-ink-3">실시간 피드백은 촬영·측정 상태 안내이며 진단·처방이 아닙니다. 응급 상황 감시 기능이 아니며, 치료사 연결은 의료 감독을 의미하지 않습니다.</p>
      </div>
    </Panel>
  );
}

const CONSENT_TEXT = "환자 동의가 없어 측정값을 표시하지 않습니다.";

/** 잠정 결과와 확정 결과를 나란히(서로 덮어쓰지 않음) */
export function LiveSummaryCard({ s }: { s: LiveSessionSummary }) {
  return (
    <div className="grid gap-3 md:grid-cols-2" data-testid="live-result-summary">
      <div className="rounded-lg border border-line p-3">
        <p className="text-[13px] font-semibold text-ink">실시간 잠정 결과 <Badge tone="neutral">{STAGE_LABEL.PROVISIONAL}</Badge></p>
        <p className="mt-1 text-[13px] text-ink-2" data-testid="live-provisional-count">{s.provisional.repetitionCount === null ? CONSENT_TEXT : <>잠정 반복 {s.provisional.repetitionCount}회 · 관측 범위 {fmt(s.provisional.minAngle)}~{fmt(s.provisional.maxAngle)}</>}</p>
        <p className="text-[12px] text-ink-3">처리 프레임 {s.provisional.acceptedFrameCount} · 누락 Sequence {s.provisional.missingSequenceCount} · 건너뛴 프레임 {s.provisional.droppedFrameCount}</p>
      </div>
      <div className="rounded-lg border border-line p-3">
        <p className="text-[13px] font-semibold text-ink">확정 분석 <Badge tone={s.final.stage === "PUBLISHED" ? "success" : "info"}>{STAGE_LABEL[s.final.stage]}</Badge></p>
        {s.final.analysisResultId ? (
          <p className="mt-1 text-[13px] text-ink-2" data-testid="live-final-values">
            {s.final.repetitionCount !== null ? `반복 ${s.final.repetitionCount}회` : "반복 수 판정 불가"} · 관측 범위 {fmt(s.final.minAngle)}~{fmt(s.final.maxAngle)} · 품질 {s.final.qualityStatus ?? "—"} · 알고리즘 {s.final.algorithmVersion}
          </p>
        ) : (
          <p className="mt-1 text-[13px] text-ink-2">{s.differenceNotes.includes("FINAL_CONSENT_REQUIRED") ? CONSENT_TEXT : s.final.aiJobId ? "확정 분석 결과를 기다리는 중이거나 아직 공개되지 않았습니다." : "기록 종료 후 담당 치료사가 확정 분석을 요청할 수 있습니다."}</p>
        )}
        {s.differenceNotes.includes("PROVISIONAL_AND_FINAL_COUNT_DIFFER") ? <p className="text-[12px] text-ink-3">잠정 결과와 확정 결과의 반복 수가 다릅니다. 확정 결과를 기준으로 확인해 주세요.</p> : null}
      </div>
    </div>
  );
}

const fmt = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)}°`);
