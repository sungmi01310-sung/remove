"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { GaitResultDetail, GaitReviewDecision } from "@remove/shared-types";
import { ChartFrame } from "@/components/charts/chart-frame";
import { CONTEXT, SERIES } from "@/components/charts/palette";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Textarea } from "@/components/ui/textarea";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { gaitApi, gaitKeys } from "./api";
import { CategoryBars, EventDetectionChart, EventTimeline, FootPositionChart, KneeAngleChart, LEFT, NormalizedCycleChart, RIGHT, toFrameRows, toSignalRows, toWaveRows } from "./gait-charts";
import { CYCLE_LABEL, DIRECTION_LABEL, DIRECTION_STATUS_LABEL, GAIT_VIEW_LABEL, MODE_LABEL, QUALITY_LABEL, QUALITY_TONE, SEGMENT_LABEL, gaitFlag } from "./labels";

const REVIEW_LABEL = { NOT_REVIEWED: "검토 전", REVIEWED: "검토 완료", REJECTED: "검토 제외" } as const;
const COMPARISON_LABEL = { COMPARABLE: "비교 가능", COMPARISON_LIMITED: "제한적 비교", NOT_COMPARABLE: "비교 불가" } as const;
const r1 = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));
const sec = (ms: number | null | undefined) => (ms === null || ms === undefined ? "—" : `${(ms / 1000).toFixed(1)}초`);
const SOURCE = "서버 보행 분석 엔진(gait-analysis) · 저장된 브라우저 좌표";

/** STEP 12 보행 분석 결과(목록 → 상세). 실제 결과 API만 사용하며, 결과가 없을 때 수치를 만들어 보여 주지 않는다. */
export function GaitResultsPanel({ patientId, isTherapist }: { patientId?: string; isTherapist: boolean }) {
  const { orgId } = useOrg();
  const subject = patientId ?? "me";
  const list = useQuery({ queryKey: gaitKeys.results(orgId, subject), queryFn: () => (patientId ? gaitApi.forPatient(patientId) : gaitApi.mine()) });
  const [selected, setSelected] = useState<string | null>(null);
  const items = list.data?.items ?? [];
  const current = selected ?? items[0]?.id ?? null;
  return (
    <Panel title="보행 분석 결과" description={isTherapist ? "저장된 좌표로 서버에서 계산한 보행 이벤트·시간·각도 추정값입니다. 검토 후 환자에게 공개할 수 있습니다." : "치료사가 검토 후 공개한 보행 분석 결과입니다."}>
      <div className="flex flex-col gap-5" data-testid="gait-results">
        <Alert tone="info" title="단일 카메라 영상 좌표로 추정한 보행 관찰값입니다.">
          발 접촉·이탈은 영상에서 추정한 Proxy 이벤트이며 지면 반력·체중 부하를 측정한 것이 아닙니다. 보행 장애·낙상 위험·정상 여부를 판정하지 않으며, 실제 거리(cm·m/s)는 계산하지 않습니다.
        </Alert>
        {list.isError ? <Alert tone="danger" title="결과를 불러오지 못했습니다." /> : null}
        {list.data && items.length === 0 ? <p className="text-sm text-ink-3">{isTherapist ? "아직 보행 분석 결과가 없습니다. 완료된 보행 기록에서 「보행 분석 요청」을 누르세요." : "공개된 보행 분석 결과가 없습니다."}</p> : null}
        {items.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" data-testid="gait-result-list">
              <thead className="text-left text-ink-3">
                <tr>
                  {["분석 시각", "촬영 · 진행", "추정 걸음 수", "Cadence", "데이터", "검토", "공개", ""].map((h) => (
                    <th key={h} className="py-2 pr-3 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((r) => (
                  <tr key={r.id} className={r.id === current ? "bg-primary-50" : undefined}>
                    <td className="py-2 pr-3 tabular-nums">{formatDateTime(r.createdAt)}</td>
                    <td className="py-2 pr-3">{GAIT_VIEW_LABEL[r.captureView].split("(")[0]} · {DIRECTION_LABEL[r.walkingDirection].split("(")[0]}</td>
                    <td className="py-2 pr-3 tabular-nums">{r.estimatedStepCount ?? "미확정"}</td>
                    <td className="py-2 pr-3 tabular-nums">{r.cadenceStepsPerMin !== null ? `${r1(r.cadenceStepsPerMin)} steps/min` : "—"}</td>
                    <td className="py-2 pr-3"><Badge tone={QUALITY_TONE[r.qualityStatus]}>{QUALITY_LABEL[r.qualityStatus]}</Badge></td>
                    <td className="py-2 pr-3">{REVIEW_LABEL[r.reviewStatus]}</td>
                    <td className="py-2 pr-3">{r.publication === "PUBLISHED" ? "공개" : "비공개"}</td>
                    <td className="py-2 pr-3"><Button size="sm" variant="ghost" onClick={() => setSelected(r.id)}>보기</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {current ? <GaitResultDetailView key={current} id={current} isTherapist={isTherapist} subject={subject} hasHistory={items.length > 1} /> : null}
      </div>
    </Panel>
  );
}

function GaitResultDetailView({ id, isTherapist, subject, hasHistory }: { id: string; isTherapist: boolean; subject: string; hasHistory: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: gaitKeys.detail(orgId, id), queryFn: () => gaitApi.detail(id) });
  const ts = useQuery({ queryKey: gaitKeys.timeSeries(orgId, id), queryFn: () => gaitApi.timeSeries(id), enabled: Boolean(q.data?.timeSeriesAvailable), retry: false });
  const cmp = useQuery({ queryKey: gaitKeys.compare(orgId, id), queryFn: () => gaitApi.compare(id), enabled: hasHistory, retry: false });
  const [note, setNote] = useState("");
  const [signalSide, setSignalSide] = useState<"LEFT" | "RIGHT">("LEFT");
  const refresh = (d: GaitResultDetail) => {
    qc.setQueryData(gaitKeys.detail(orgId, id), d);
    void qc.invalidateQueries({ queryKey: gaitKeys.results(orgId, subject) });
  };
  const review = useMutation({ mutationFn: (decision: GaitReviewDecision) => gaitApi.review(id, decision, note), onSuccess: (d) => (setNote(""), refresh(d)), onError: () => toast.error("검토를 저장하지 못했습니다.") });
  const publish = useMutation({ mutationFn: () => gaitApi.publish(id), onSuccess: refresh, onError: () => toast.error("공개하지 못했습니다. 검토 완료 상태인지 확인하세요.") });
  const frameRows = useMemo(() => (ts.data ? toFrameRows(ts.data.timeSeries) : []), [ts.data]);
  const signalRows = useMemo(() => (ts.data && q.data ? toSignalRows(ts.data.timeSeries, q.data.analysis.events, signalSide) : []), [ts.data, q.data, signalSide]);

  if (q.isError) return <Alert tone="danger" title="결과 상세를 불러오지 못했습니다." />;
  if (!q.data) return <p className="text-sm text-ink-3">결과 불러오는 중…</p>;
  const d = q.data;
  const a = d.analysis;
  const obs = a.observationSummary;
  const period = `기록 ${sec(obs.recordingDurationMs)} · 관측 ${r1(obs.observedFps)} FPS`;
  const waveRows = toWaveRows(a.waveformSummary);
  const validSteps = a.stepIntervals.filter((s) => s.valid);
  const stepRows = validSteps.map((s, i) => ({ k: `${i + 1}`, left: s.side === "LEFT" ? s.durationMs : null, right: s.side === "RIGHT" ? s.durationMs : null }));
  const strideCycles = a.strideSummary.cycles.filter((c) => c.strideTimeValid && c.durationMs !== null);
  const strideRows = strideCycles.map((c) => ({ k: c.cycleId, left: c.bodySide === "LEFT" ? c.durationMs : null, right: c.bodySide === "RIGHT" ? c.durationMs : null }));
  const complete = a.strideSummary.cycles.filter((c) => c.cycleStatus === "COMPLETE" && c.stanceProxyPercent !== null);
  const stanceRows = complete.map((c) => ({ k: c.cycleId, stance: c.stanceProxyPercent, swing: c.swingProxyPercent }));
  const qualityRows = [
    { k: "전체 프레임", n: obs.totalFrames },
    { k: "Pose 검출", n: obs.poseDetectedFrames },
    { k: "골반 중심 유효", n: obs.hipCenterValidFrames },
    { k: "왼발 뒤꿈치 유효", n: obs.heelValidFrames.LEFT },
    { k: "오른발 뒤꿈치 유효", n: obs.heelValidFrames.RIGHT },
    { k: "구간 분리(공백)", n: Object.values(obs.segmentBreaks).reduce((x, y) => x + y, 0) },
  ];
  const stepSym = a.symmetrySummary.find((s) => s.metric === "STEP_TIME_MS");
  const noData = (list: unknown[]) => list.length === 0;

  return (
    <div className="flex flex-col gap-5 border-t border-line pt-5" data-testid="gait-result-detail">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] md:grid-cols-4">
        <Item k="분석 시각" v={formatDateTime(d.createdAt)} />
        <Item k="촬영 · 진행 · 모드" v={`${GAIT_VIEW_LABEL[d.captureView].split("(")[0]} · ${DIRECTION_LABEL[d.walkingDirection].split("(")[0]} · ${MODE_LABEL[d.walkingMode].split("(")[0]}`} />
        <Item k="데이터 품질" v={<span data-testid="gait-quality"><Badge tone={QUALITY_TONE[d.qualityStatus]}>{QUALITY_LABEL[d.qualityStatus]}</Badge></span>} />
        <Item k="검토 · 공개" v={`${REVIEW_LABEL[d.reviewStatus]} · ${d.publication === "PUBLISHED" ? "공개" : "비공개"}`} />
        <Item k="추정 걸음 수" v={<span data-testid="gait-step-count">{d.estimatedStepCount ?? "미확정"}</span>} />
        <Item k="평균 Step Time" v={d.meanStepTimeMs !== null ? `${r1(d.meanStepTimeMs, 0)} ms` : "—"} />
        <Item k="중앙 Stride Time(왼·오)" v={`${r1(d.leftMedianStrideTimeMs, 0)} / ${r1(d.rightMedianStrideTimeMs, 0)} ms`} />
        <Item k="Cadence" v={<span data-testid="gait-cadence">{d.cadenceStepsPerMin !== null ? `${r1(d.cadenceStepsPerMin)} steps/min` : "—"}</span>} />
        <Item k="진행 방향 확인" v={a.directionSummary ? DIRECTION_STATUS_LABEL[a.directionSummary.status] ?? a.directionSummary.status : "—"} />
        <Item k="유효 주기 수" v={d.validCycleCount} />
        <Item k="Step Time 좌우 차이(SI)" v={stepSym?.symmetryIndexPercent !== null && stepSym?.symmetryIndexPercent !== undefined ? `${r1(stepSym.symmetryIndexPercent)}% (산술값)` : "비교 안 함"} />
        <Item k="좌표 출처 · 알고리즘" v={`${a.inputSource === "CLIENT_MODEL" ? "브라우저 모델" : a.inputSource} · ${a.algorithmVersion}`} />
      </dl>
      {a.insufficientReasons.length ? (
        <div data-testid="gait-insufficient">
          <Alert tone="warning" title="보행 이벤트를 검출하지 않았습니다.">
            사유: {a.insufficientReasons.map(gaitFlag).join(", ")}. 측정하지 않은 값은 비워 두며 0이나 임의 수치로 채우지 않습니다.
          </Alert>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1.5" data-testid="gait-flags">
        {a.qualityFlags.map((f) => (
          <Badge key={f} tone="neutral">{gaitFlag(f)}</Badge>
        ))}
      </div>

      <section aria-label="보행 이벤트 Timeline" className="flex flex-col gap-2">
        <h3 className="text-[15px] font-bold text-navy">보행 이벤트 Timeline</h3>
        <EventTimeline analysis={a} />
        <p className="text-[12px] text-ink-3">구간: {a.walkingSegments.map((s) => `${SEGMENT_LABEL[s.label] ?? s.label} ${sec(s.startMs)}~${sec(s.endMs)}`).join(" · ") || "—"}</p>
      </section>

      {d.timeSeriesAvailable ? (
        ts.isError ? (
          <Alert tone="warning" title="시계열을 불러오지 못했습니다(무결성 확인 실패 또는 저장소 오류)." />
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <ChartFrame title="1. 발 상대 위치" description="골반 중심 대비 발뒤꿈치 전후 위치(진행 방향 +), 단위 몸통 길이 비율" source={SOURCE} period={period} legend={[{ label: "왼발", color: LEFT.color }, { label: "오른발", color: RIGHT.color, dashed: true }]} table={{ caption: "발 상대 위치", columns: ["시간(초)", "왼발", "오른발"], rows: frameRows.slice(0, 300).map((r) => [r.t, r.leftHeel ?? "—", r.rightHeel ?? "—"]) }} empty={noData(frameRows)}>
              <FootPositionChart rows={frameRows} />
            </ChartFrame>
            <ChartFrame
              title="2. 이벤트 검출(IC Proxy)"
              description={
                <span className="flex flex-wrap items-center gap-2">
                  Raw·Smoothed 신호와 확정/거부 후보
                  <Button size="sm" variant={signalSide === "LEFT" ? "secondary" : "ghost"} onClick={() => setSignalSide("LEFT")}>왼발</Button>
                  <Button size="sm" variant={signalSide === "RIGHT" ? "secondary" : "ghost"} onClick={() => setSignalSide("RIGHT")}>오른발</Button>
                </span>
              }
              source={SOURCE}
              period={period}
              legend={[{ label: "Raw", color: CONTEXT }, { label: "Smoothed", color: signalSide === "LEFT" ? LEFT.color : RIGHT.color }]}
              table={{ caption: "이벤트 후보", columns: ["시각(초)", "발", "종류", "확정", "사유"], rows: a.events.filter((e) => e.bodySide === signalSide).map((e) => [(e.timestampMs / 1000).toFixed(2), e.bodySide, e.eventType, e.accepted ? "확정" : "거부", e.rejectionReason ?? "—"]) }}
              empty={noData(signalRows)}
            >
              <EventDetectionChart rows={signalRows} color={signalSide === "LEFT" ? LEFT.color : RIGHT.color} />
            </ChartFrame>
            <ChartFrame title="5. 무릎 각도 변화" description="무릎 굴곡 Proxy = 180° − 영상 투영 내부각(각도계 측정값 아님)" source={SOURCE} period={period} legend={[{ label: "왼쪽", color: LEFT.color }, { label: "오른쪽", color: RIGHT.color, dashed: true }]} table={{ caption: "무릎 각도", columns: ["시간(초)", "왼쪽(°)", "오른쪽(°)"], rows: frameRows.slice(0, 300).map((r) => [r.t, r.leftKnee ?? "—", r.rightKnee ?? "—"]) }} empty={noData(frameRows)}>
              <KneeAngleChart rows={frameRows} />
            </ChartFrame>
            <ChartFrame title="8. 관측 품질" description="프레임 수(보간은 관측으로 세지 않음)" source={SOURCE} period={period} table={{ caption: "관측 품질", columns: ["항목", "프레임"], rows: qualityRows.map((r) => [r.k, r.n]) }}>
              <CategoryBars data={qualityRows} category="k" series={[{ key: "n", label: "프레임", color: SERIES[2] }]} yLabel="프레임 수" unit="" />
            </ChartFrame>
          </div>
        )
      ) : (
        <p className="text-[12.5px] text-ink-3">이 결과에는 시계열이 없습니다(분석하지 않은 기록 — 그래프를 만들지 않음).</p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartFrame title="3. Step Time 좌우 비교" description="반대쪽 발의 연속 IC Proxy 사이 시간(ms)" source={SOURCE} period={period} legend={[{ label: "LEFT_STEP_TIME", color: LEFT.color }, { label: "RIGHT_STEP_TIME", color: RIGHT.color }]} table={{ caption: "Step Time", columns: ["순번", "왼쪽(ms)", "오른쪽(ms)"], rows: stepRows.map((r) => [r.k, r.left ?? "—", r.right ?? "—"]) }} empty={noData(stepRows)} emptyText="유효한 Step Interval이 없습니다.">
          <CategoryBars data={stepRows} category="k" series={[{ key: "left", label: "왼쪽", color: LEFT.color }, { key: "right", label: "오른쪽", color: RIGHT.color }]} yLabel="ms" unit=" ms" />
        </ChartFrame>
        <ChartFrame title="4. Stride Duration" description="같은 발의 연속 IC Proxy 사이 시간(유효 Stride만, ms)" source={SOURCE} period={period} table={{ caption: "Stride", columns: ["주기", "왼쪽(ms)", "오른쪽(ms)"], rows: strideRows.map((r) => [r.k, r.left ?? "—", r.right ?? "—"]) }} empty={noData(strideRows)} emptyText="유효한 Stride가 없습니다.">
          <CategoryBars data={strideRows} category="k" series={[{ key: "left", label: "왼쪽", color: LEFT.color }, { key: "right", label: "오른쪽", color: RIGHT.color }]} yLabel="ms" unit=" ms" />
        </ChartFrame>
        <ChartFrame title="6. 시간 정규화 보행 주기" description="무릎 굴곡 Proxy, 0~100% 101점 재표본화(관측 분해능이 늘어난 것이 아님), 띠 = Q1~Q3" source={SOURCE} period={`주기 왼쪽 ${a.waveformSummary.knee.LEFT?.cycleCount ?? 0} · 오른쪽 ${a.waveformSummary.knee.RIGHT?.cycleCount ?? 0}개`} legend={[{ label: "왼쪽 중앙값", color: LEFT.color }, { label: "오른쪽 중앙값", color: RIGHT.color, dashed: true }]} table={{ caption: "정규화 주기", columns: ["%", "왼쪽(°)", "오른쪽(°)", "유효 주기(왼/오)"], rows: waveRows.filter((_, i) => i % 5 === 0).map((r) => [r.pct, r.left ?? "—", r.right ?? "—", `${r.leftN}/${r.rightN}`]) }} empty={waveRows.every((r) => r.left === null && r.right === null)} emptyText="정규화할 유효 주기가 없습니다.">
          <NormalizedCycleChart rows={waveRows} />
        </ChartFrame>
        <ChartFrame title="7. Stance / Swing Proxy" description="완전 주기(IC → FO → IC)만, 주기 대비 % — 체중 지지 측정 아님" source={SOURCE} period={period} legend={[{ label: "Stance Proxy", color: SERIES[0] }, { label: "Swing Proxy", color: CONTEXT }]} table={{ caption: "Stance/Swing", columns: ["주기", "Stance(%)", "Swing(%)"], rows: stanceRows.map((r) => [r.k, r1(r.stance), r1(r.swing)]) }} empty={noData(stanceRows)} emptyText="Foot Off가 확인된 완전 주기가 없습니다.">
          <CategoryBars data={stanceRows} category="k" series={[{ key: "stance", label: "Stance Proxy", color: SERIES[0] }, { key: "swing", label: "Swing Proxy", color: CONTEXT }]} yLabel="%" unit="%" stacked />
        </ChartFrame>
      </div>

      <section aria-label="주기 목록" className="overflow-x-auto">
        <h3 className="mb-2 text-[15px] font-bold text-navy">보행 주기</h3>
        <table className="w-full text-[12.5px]" data-testid="gait-cycle-table">
          <thead className="text-left text-ink-3">
            <tr>{["주기", "발", "상태", "시작~끝", "Stride(ms)", "Stance/Swing Proxy", "플래그"].map((h) => <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {a.strideSummary.cycles.map((c) => (
              <tr key={c.cycleId}>
                <td className="py-1.5 pr-3">{c.cycleId}</td>
                <td className="py-1.5 pr-3">{c.bodySide === "LEFT" ? "왼발" : "오른발"}</td>
                <td className="py-1.5 pr-3">{CYCLE_LABEL[c.cycleStatus]}</td>
                <td className="py-1.5 pr-3 tabular-nums">{sec(c.startTimeMs)}~{sec(c.endTimeMs)}</td>
                <td className="py-1.5 pr-3 tabular-nums">{c.strideTimeValid ? r1(c.durationMs, 0) : "—"}</td>
                <td className="py-1.5 pr-3 tabular-nums">{c.stanceProxyPercent !== null ? `${r1(c.stanceProxyPercent)}% / ${r1(c.swingProxyPercent)}%` : "—"}</td>
                <td className="py-1.5 pr-3">{c.qualityFlags.map(gaitFlag).join(", ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {hasHistory ? (
        <section aria-label="이전 결과 비교" className="flex flex-col gap-2 rounded-lg border border-line p-4" data-testid="gait-compare">
          <h3 className="text-[15px] font-bold text-navy">이전 보행 결과와 비교</h3>
          {cmp.isError ? <p className="text-[12.5px] text-ink-3">비교할 이전 결과가 없습니다.</p> : null}
          {cmp.data ? (
            <>
              <p className="text-[13px]">
                <Badge tone={cmp.data.status === "COMPARABLE" ? "success" : cmp.data.status === "COMPARISON_LIMITED" ? "warning" : "neutral"}>{COMPARISON_LABEL[cmp.data.status]}</Badge>{" "}
                <span className="text-ink-3">{cmp.data.reasons.map(gaitFlag).join(", ")}</span>
              </p>
              <table className="w-full text-[12.5px]">
                <thead className="text-left text-ink-3"><tr>{["항목", "이전", "현재", "차이(현재−이전)", "상태"].map((h) => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {cmp.data.metrics.map((m) => (
                    <tr key={m.code}>
                      <td className="py-1 pr-3">{m.code}</td>
                      <td className="py-1 pr-3 tabular-nums">{r1(m.previousValue)}</td>
                      <td className="py-1 pr-3 tabular-nums">{r1(m.currentValue)}</td>
                      <td className="py-1 pr-3 tabular-nums">{m.delta !== null ? r1(m.delta) : "—"}</td>
                      <td className="py-1 pr-3">{COMPARISON_LABEL[m.status]}{m.reasons.length ? ` (${m.reasons.map(gaitFlag).join(", ")})` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[12px] text-ink-3">{cmp.data.note}</p>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="text-[12.5px] text-ink-2" data-testid="gait-limitations">
        <h3 className="mb-1 text-[14px] font-bold text-navy">측정 제한사항</h3>
        <ul className="list-disc pl-5">
          <li>단일 카메라 2D 투영 좌표 기반 추정 — 임상 보행 검사 장비와 같은 측정이 아님</li>
          <li>이벤트는 운동학적 Proxy(Zeni 등 2008 방식을 MediaPipe 골반 중심으로 변형) — 실제 사람 데이터로 정확도를 검증하지 않음</li>
          <li>거리는 몸통 길이 비율·픽셀만 — cm·m/s는 공간 보정이 없어 계산하지 않음</li>
          <li>카메라 기울기·원근·카메라 움직임은 확인하지 않음</li>
          <li>수치 변화는 회복·악화·치료 효과를 뜻하지 않음</li>
        </ul>
      </section>

      {isTherapist ? (
        <section className="flex flex-col gap-3 rounded-lg border border-line p-4" aria-label="치료사 검토" data-testid="gait-review">
          <h3 className="text-[15px] font-bold text-navy">치료사 검토 · 공개</h3>
          <p className="text-[12.5px] text-ink-3">검토는 촬영 조건·이벤트 추정 확인 기록이며 임상적 유효성 인증이 아닙니다.</p>
          {d.reviews.length ? (
            <ul className="text-[12.5px] text-ink-2">
              {d.reviews.map((r) => (
                <li key={r.id}>{formatDateTime(r.createdAt)} · {r.reviewerName} · {REVIEW_LABEL[r.decision]}{r.note ? ` — ${r.note}` : ""}</li>
              ))}
            </ul>
          ) : null}
          <Textarea aria-label="검토 메모" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="촬영 조건·이벤트 확인 메모(선택)" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => review.mutate("REVIEWED")} disabled={review.isPending} data-testid="gait-review-approve">검토 완료</Button>
            <Button size="sm" variant="secondary" onClick={() => review.mutate("REJECTED")} disabled={review.isPending}>검토 제외</Button>
            <Button size="sm" variant="secondary" onClick={() => publish.mutate()} disabled={publish.isPending || d.publication === "PUBLISHED" || d.reviewStatus !== "REVIEWED"} data-testid="gait-publish">
              {d.publication === "PUBLISHED" ? "공개됨" : "환자에게 공개"}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-ink-3">{k}</dt>
      <dd className="text-ink">{v}</dd>
    </div>
  );
}
