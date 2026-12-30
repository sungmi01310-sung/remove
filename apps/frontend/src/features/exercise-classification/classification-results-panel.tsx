"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { CLASSIFICATION_CLASSES, type AnalyzedBodySide, type ClassificationConfirmationDecision, type ExerciseClassificationResultDetail } from "@remove/shared-types";
import { BarChart } from "@/components/charts/bar-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { SERIES } from "@/components/charts/palette";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { exerciseApi, exerciseKeys } from "@/features/pose-estimation/api/exercise.api";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { classificationApi, classificationKeys } from "./api";
import { CLASS_LABEL, DECISION_LABEL, MATCH_LABEL, NEXT_ACTION_LABEL, REVIEW_LABEL, STATUS_LABEL, flagText, num, pct, statusTone } from "./labels";

/**
 * STEP 11 운동 종류 분류 결과. 서버의 학습된 모델이 계산한 결과만 표시한다.
 * 예측은 치료사 확인 전에는 세션·운동·수행 기록·재활 계획을 바꾸지 않는다. 환자는 치료사가 공개한 결과만 본다.
 */
export function ClassificationResultsPanel({ patientId, isTherapist }: { patientId?: string; isTherapist: boolean }) {
  const { orgId } = useOrg();
  const subject = patientId ?? "me";
  const list = useQuery({ queryKey: classificationKeys.results(orgId, subject), queryFn: () => (patientId ? classificationApi.forPatient(patientId) : classificationApi.mine()) });
  const [selected, setSelected] = useState<string | null>(null);
  const current = selected ?? list.data?.[0]?.id ?? null;
  return (
    <Panel title="AI 운동 인식 결과" description={isTherapist ? "저장된 좌표로 서버의 학습 모델이 추정한 운동 종류입니다. 확인 후 동작 분석을 요청할 수 있습니다." : "치료사가 검토 후 공개한 결과입니다."}>
      <div className="flex flex-col gap-5" data-testid="classification-results">
        <Alert tone="info" title="모델 출력 점수는 확률이나 운동 정확도가 아닙니다.">
          사전에 정한 운동 종류를 추정할 뿐이며, 운동이 안전한지·올바른지 판단하지 않습니다. 확정하지 못한 결과는 의료적 위험을 뜻하지 않습니다.
        </Alert>
        {list.isError ? <Alert tone="danger" title="결과를 불러오지 못했습니다." /> : null}
        {list.data && list.data.length === 0 ? <p className="text-sm text-ink-3">{isTherapist ? "아직 결과가 없습니다. 완료된 기록에서 「AI 운동 인식 요청」을 누르세요." : "공개된 결과가 없습니다."}</p> : null}
        {list.data && list.data.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" data-testid="classification-result-list">
              <thead className="text-left text-ink-3">
                <tr>
                  {["분석 시각", "판정", "제안 운동", "모델 점수", "모델", "확인", "검토", "공개", ""].map((h) => (
                    <th key={h} className="py-2 pr-3 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((r) => (
                  <tr key={r.id} className={r.id === current ? "bg-primary-50" : undefined}>
                    <td className="py-2 pr-3 tabular-nums">{formatDateTime(r.createdAt)}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={statusTone(r.classificationStatus)}>{STATUS_LABEL[r.classificationStatus]}</Badge>
                    </td>
                    <td className="py-2 pr-3">{r.predictedExerciseType ? CLASS_LABEL[r.predictedExerciseType] : "—"}</td>
                    <td className="py-2 pr-3 tabular-nums">{num(r.predictedScore, 2)}</td>
                    <td className="py-2 pr-3 text-[12px]">
                      {r.modelVersion ?? r.modelId}
                      {r.syntheticTrainingOnly ? <Badge tone="warning">Synthetic 학습</Badge> : null}
                    </td>
                    <td className="py-2 pr-3">{r.latestConfirmation ? DECISION_LABEL[r.latestConfirmation.decision] : "—"}</td>
                    <td className="py-2 pr-3">{REVIEW_LABEL[r.reviewStatus]}</td>
                    <td className="py-2 pr-3">{r.publication === "PUBLISHED" ? "공개" : "비공개"}</td>
                    <td className="py-2 pr-3">
                      <Button size="sm" variant="ghost" onClick={() => setSelected(r.id)}>
                        보기
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {current ? <ResultDetail key={current} id={current} isTherapist={isTherapist} subject={subject} patientId={patientId} /> : null}
      </div>
    </Panel>
  );
}

function ResultDetail({ id, isTherapist, subject, patientId }: { id: string; isTherapist: boolean; subject: string; patientId?: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: classificationKeys.detail(orgId, id), queryFn: () => classificationApi.detail(id) });
  const [note, setNote] = useState("");
  const refresh = (d: ExerciseClassificationResultDetail) => {
    qc.setQueryData(classificationKeys.detail(orgId, id), d);
    void qc.invalidateQueries({ queryKey: classificationKeys.results(orgId, subject) });
  };
  const review = useMutation({ mutationFn: (decision: "REVIEWED" | "REJECTED") => classificationApi.review(id, decision, note), onSuccess: (d) => (setNote(""), refresh(d)), onError: () => toast.error("검토를 저장하지 못했습니다.") });
  const publish = useMutation({ mutationFn: () => classificationApi.publish(id), onSuccess: refresh, onError: () => toast.error("공개하지 못했습니다. 검토 완료 상태인지 확인하세요.") });

  if (q.isError) return <Alert tone="danger" title="결과 상세를 불러오지 못했습니다." />;
  if (!q.data) return <p className="text-sm text-ink-3">결과 불러오는 중…</p>;
  const d = q.data;
  const r = d.result;
  const scores = CLASSIFICATION_CLASSES.map((c) => ({ k: CLASS_LABEL[c], score: Math.round((r.classScores[c] ?? 0) * 1000) / 1000 }));
  const windows = r.windowPredictions;
  return (
    <div className="flex flex-col gap-5 border-t border-line pt-5" data-testid="classification-result-detail">
      {d.syntheticTrainingOnly || r.modelStatus === "EXPERIMENTAL" ? (
        <Alert tone="warning" title="Synthetic 데이터로만 학습한 실험용 모델의 결과입니다.">실제 사람의 운동 분류 성능은 검증되지 않았습니다. 기술 시연용으로만 참고하세요.</Alert>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] md:grid-cols-4">
        <Item k="판정" v={<Badge tone={statusTone(r.classificationStatus)}><span data-testid="classification-status">{STATUS_LABEL[r.classificationStatus]}</span></Badge>} />
        <Item k="제안 운동" v={<span className="font-semibold" data-testid="classification-predicted">{r.predictedExerciseType ? CLASS_LABEL[r.predictedExerciseType] : "확정하지 않음"}</span>} />
        <Item k="모델 출력 점수(1위 · 2위 차이)" v={`${num(r.predictedScore, 3)} · ${num(r.scoreMargin, 3)}`} />
        <Item k="2위 후보" v={r.top2Class ? `${CLASS_LABEL[r.top2Class]} (${num(r.top2Score, 3)})` : "—"} />
        <Item k="Window 일치율" v={pct(r.windowAgreement)} />
        <Item k="지정 운동과 비교" v={<span data-testid="classification-match">{MATCH_LABEL[d.assignedMatch]}</span>} />
        <Item k="다음 작업" v={NEXT_ACTION_LABEL[r.recommendedNextAction] ?? r.recommendedNextAction} />
        <Item k="모델" v={`${r.classificationModelId} · ${r.modelArchitecture} · ${r.modelStatus}`} />
        <Item k="좌표 출처 · 분류 출처" v={`${r.inputSource === "CLIENT_MODEL" ? "브라우저 MediaPipe" : r.inputSource} · 서버 학습 모델`} />
        <Item k="학습 데이터" v={`${r.datasetVersion} (${r.trainingDataSource.join(", ")})`} />
        <Item k="점수 보정" v={`${r.scoreCalibrationStatus} (T=${num(r.temperature, 3)})`} />
        <Item k="추론" v={`${r.inferenceDevice} · ${num(r.inferenceTimeMs, 1)} ms`} />
      </dl>

      <div className="grid gap-5 lg:grid-cols-2">
        <ChartFrame
          title="클래스별 모델 출력 점수(Window 평균)"
          description="Softmax 점수(Temperature 적용) — 확률·정확도가 아님"
          source="서버 학습 모델(exercise-classification)"
          period={`기록 ${(r.observationSummary.recordingDurationMs / 1000).toFixed(1)}초 · Window ${r.observationSummary.acceptedWindows}개`}
          height={220}
          empty={r.observationSummary.acceptedWindows === 0}
          emptyText="분석에 쓸 수 있는 Window가 없습니다"
          table={{ caption: "클래스별 점수", columns: ["클래스", "점수"], rows: scores.map((s) => [s.k, s.score]) }}
        >
          <BarChart data={scores} categoryKey="k" series={[{ key: "score", label: "점수", color: SERIES[0] }]} xLabel="클래스" yLabel="점수" yDomain={[0, 1]} />
        </ChartFrame>
        <section className="flex flex-col gap-2" aria-label="Window별 예측">
          <h3 className="text-[15px] font-bold text-navy">Window별 예측(4초 구간)</h3>
          <div className="max-h-64 overflow-auto rounded-md border border-line">
            <table className="w-full text-[12.5px]" data-testid="classification-windows">
              <thead className="sticky top-0 bg-canvas text-left text-ink-3">
                <tr>
                  {["구간(초)", "품질", "예측", "점수", "판정"].map((h) => (
                    <th key={h} className="px-2 py-1.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {windows.map((w) => (
                  <tr key={w.windowStartMs}>
                    <td className="px-2 py-1 tabular-nums">
                      {(w.windowStartMs / 1000).toFixed(1)}~{(w.windowEndMs / 1000).toFixed(1)}
                    </td>
                    <td className="px-2 py-1">{flagText(w.qualityStatus)}</td>
                    <td className="px-2 py-1">{w.predictedClass ? CLASS_LABEL[w.predictedClass] : "—"}</td>
                    <td className="px-2 py-1 tabular-nums">{num(w.score, 2)}</td>
                    <td className="px-2 py-1">{w.decision ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11.5px] text-ink-3">운동 구간을 자동으로 나누는 모델이 아니라, 고정 길이 구간마다 분류한 뒤 평균한 결과입니다.</p>
        </section>
      </div>

      <div className="flex flex-wrap gap-2 text-[12.5px]">
        <span className="text-ink-3">관측:</span>
        <span>
          프레임 {r.observationSummary.totalFrames}(미검출 {r.observationSummary.noPoseFrames}) · 실제 기록 {num(r.observationSummary.observedFps, 1)} FPS · Window {r.observationSummary.acceptedWindows}/{r.observationSummary.candidateWindows}
        </span>
        {r.qualityFlags.map((f) => (
          <Badge key={f} tone="neutral">
            {flagText(f)}
          </Badge>
        ))}
      </div>
      <ul className="list-disc pl-5 text-[12.5px] text-ink-2" data-testid="classification-limitations">
        {r.limitations.map((l) => (
          <li key={l}>{flagText(l)}</li>
        ))}
      </ul>

      {d.confirmations.length ? (
        <section className="text-[12.5px] text-ink-2" aria-label="확인 이력">
          <h3 className="text-[14px] font-semibold text-ink">치료사 확인 이력</h3>
          <ul>
            {d.confirmations.map((c) => (
              <li key={c.id}>
                {formatDateTime(c.createdAt)} · {c.confirmedByName} · {DECISION_LABEL[c.decision]}
                {c.exerciseName ? ` — ${c.exerciseName}(${c.analyzedBodySide === "LEFT" ? "왼쪽" : "오른쪽"})` : ""}
                {c.note ? ` · ${c.note}` : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {isTherapist && patientId ? <ConfirmSection detail={d} patientId={patientId} onDone={refresh} /> : null}

      {isTherapist ? (
        <section className="flex flex-col gap-3 rounded-lg border border-line p-4" aria-label="치료사 검토" data-testid="classification-review">
          <h3 className="text-[15px] font-semibold text-ink">치료사 검토 · 공개</h3>
          <p className="text-[12.5px] text-ink-3">검토는 촬영 조건·분류 결과 확인 기록이며 임상적 유효성 인증이 아닙니다.</p>
          {d.reviews.length ? (
            <ul className="text-[12.5px] text-ink-2">
              {d.reviews.map((v) => (
                <li key={v.id}>
                  {formatDateTime(v.createdAt)} · {v.reviewerName} · {REVIEW_LABEL[v.decision]}
                  {v.note ? ` — ${v.note}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          <Textarea aria-label="검토 메모" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="검토 메모(선택)" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => review.mutate("REVIEWED")} disabled={review.isPending} data-testid="classification-review-approve">
              검토 완료
            </Button>
            <Button size="sm" variant="secondary" onClick={() => review.mutate("REJECTED")} disabled={review.isPending}>
              검토 제외
            </Button>
            <Button size="sm" variant="secondary" onClick={() => publish.mutate()} disabled={publish.isPending || d.publication === "PUBLISHED" || d.reviewStatus !== "REVIEWED"} data-testid="classification-publish">
              {d.publication === "PUBLISHED" ? "공개됨" : "환자에게 공개"}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** 치료사 확인 → (운동·측면 확정 시) STEP 10 동작 분석 요청. 측면은 모델이 검증하지 않으므로 치료사가 선택한다 */
function ConfirmSection({ detail, patientId, onDone }: { detail: ExerciseClassificationResultDetail; patientId: string; onDone: (d: ExerciseClassificationResultDetail) => void }) {
  const { orgId } = useOrg();
  const catalog = useQuery({ queryKey: exerciseKeys.catalog(orgId), queryFn: exerciseApi.catalog });
  const predicted = detail.result.classificationStatus === "CLASSIFIED" ? detail.predictedExerciseType : null;
  const matching = catalog.data?.filter((c) => c.exerciseType === predicted) ?? [];
  const [templateId, setTemplateId] = useState<string>("");
  const [side, setSide] = useState<AnalyzedBodySide | "">("");
  const [note, setNote] = useState("");
  const item = catalog.data?.find((c) => c.exerciseTemplateId === templateId);
  const decision: ClassificationConfirmationDecision = item && predicted && item.exerciseType === predicted ? "CONFIRMED_PREDICTION" : "MANUAL_SELECTION";
  const sides = item?.supportedSides.filter((s) => (item.supportedCaptureViews[s] ?? []).includes(detail.captureView as never)) ?? [];
  const confirm = useMutation({
    mutationFn: (dec: ClassificationConfirmationDecision) =>
      classificationApi.confirm(detail.id, dec === "REJECTED_PREDICTION" ? { decision: dec, ...(note.trim() ? { note } : {}) } : { decision: dec, exerciseTemplateId: templateId, analyzedBodySide: side as AnalyzedBodySide, ...(note.trim() ? { note } : {}) }),
    onSuccess: (d) => (setNote(""), onDone(d)),
    onError: () => toast.error("확인을 저장하지 못했습니다(운동·측면·촬영 방향 조합을 확인하세요)."),
  });
  const latest = detail.latestConfirmation;
  const motion = useMutation({
    mutationFn: () => classificationApi.requestMotionAnalysis(patientId, detail.motionSessionId, latest!.id),
    onSuccess: () => toast.success("동작 분석을 요청했습니다. 운동 동작 분석 화면에서 결과를 확인하세요."),
    onError: (e: { code?: string }) => toast.error(e.code === "RESOURCE_CONFLICT" ? "이 기록에 진행 중인 분석이 있습니다." : "동작 분석을 요청하지 못했습니다."),
  });
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line p-4" aria-label="운동 종류 확인" data-testid="classification-confirm">
      <h3 className="text-[15px] font-semibold text-ink">운동 종류 확인</h3>
      <p className="text-[12.5px] text-ink-3">
        AI 제안을 그대로 적용하지 않습니다. 확인한 운동·측정 쪽은 이 기록의 동작 분석(STEP 10)에만 쓰이며, 환자 운동 계획·수행 기록은 바뀌지 않습니다.
        {predicted && matching.length === 0 ? " 제안된 종류의 분석 정의가 기관에 없어 다른 운동을 직접 선택해야 합니다." : ""}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
          운동
          <Select
            data-testid="confirm-exercise"
            value={templateId}
            onChange={(e) => (setTemplateId(e.target.value), setSide(""))}
            options={[{ value: "", label: "선택하세요" }, ...(catalog.data ?? []).map((c) => ({ value: c.exerciseTemplateId, label: `${c.exerciseName}${c.exerciseType === predicted ? " (AI 제안과 같은 종류)" : ""}` }))]}
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
          측정할 쪽(촬영 방향에 맞는 쪽만)
          <Select data-testid="confirm-side" value={side} disabled={!item} onChange={(e) => setSide(e.target.value as AnalyzedBodySide)} options={[{ value: "", label: "선택하세요" }, ...sides.map((s) => ({ value: s, label: s === "LEFT" ? "왼쪽" : "오른쪽" }))]} />
        </label>
      </div>
      <Textarea aria-label="확인 메모" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="확인 메모(선택)" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!templateId || !side || confirm.isPending} onClick={() => confirm.mutate(decision)} data-testid="confirm-submit">
          {decision === "CONFIRMED_PREDICTION" ? "AI 제안 수용" : "선택한 운동으로 확인"}
        </Button>
        <Button size="sm" variant="secondary" disabled={confirm.isPending} onClick={() => confirm.mutate("REJECTED_PREDICTION")}>
          예측 거부
        </Button>
        {latest && latest.decision !== "REJECTED_PREDICTION" ? (
          <Button size="sm" variant="secondary" disabled={motion.isPending || motion.isSuccess} onClick={() => motion.mutate()} data-testid="request-motion-from-confirmation">
            확인한 운동으로 동작 분석 요청
          </Button>
        ) : null}
        <Link href={`/therapist/patients/${patientId}/analysis/exercise`} className="self-center text-[13px] font-semibold text-primary hover:underline">
          운동 동작 분석 결과 보기
        </Link>
      </div>
    </section>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-3">{k}</dt>
      <dd className="text-ink">{v}</dd>
    </div>
  );
}
