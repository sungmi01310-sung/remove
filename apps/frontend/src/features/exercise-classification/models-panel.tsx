"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CLASSIFICATION_CLASSES, type ClassificationClass, type ClassificationModelEntry } from "@remove/shared-types";
import { BarChart } from "@/components/charts/bar-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LineChart } from "@/components/charts/line-chart";
import { SERIES } from "@/components/charts/palette";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { classificationApi, classificationKeys } from "./api";
import { CLASS_LABEL, MODEL_STATUS_LABEL, num, pct } from "./labels";

/* evaluation-summary.json 구조(개인정보 없음) — 서버가 레지스트리 패키지에서 그대로 전달 */
interface PerClass {
  precision: number;
  recall: number;
  f1: number;
  support: number;
}
interface ExperimentRow {
  id: string;
  kind: string;
  featureSet: string;
  validationMacroF1: number;
  validationAccuracy: number;
  testMacroF1: number;
  testAccuracy: number;
  parameterCount: number | null;
  modelSizeBytes: number;
  trainSeconds: number;
  inferenceMsPerWindow: number;
}
interface Evaluation {
  selectedExperiment?: string;
  testWindow?: { accuracy: number; macroF1: number; macroPrecision: number; macroRecall: number; weightedF1: number; perClass: Record<string, PerClass>; confusionMatrix: { labels: string[]; counts: number[][]; rowNormalized: number[][] }; missingClasses: string[]; sampleCount: number };
  testRecording?: { recordingCount: number; accuracy: number; macroF1: number };
  testParticipant?: { accuracyMin: number; accuracyMax: number; accuracyStd: number };
  testCaptureView?: Record<string, { windowCount: number; accuracy: number; macroF1: number }>;
  calibration?: { temperature: number; test: Record<string, number> };
  acceptance?: { acceptedCoverage: number; acceptedAccuracy: number | null; knownMotionRejectionRate: number };
  unknownMotion?: { status: string; windowCount: number; falseAcceptanceRate?: number; acceptedAsOtherMotionRate?: number; rejectedRate?: number; heldOutSubtypes?: string[] };
  reproducibility?: { sameWeights: boolean; maxAbsLogitDifferenceValidation: number } | null;
  experiments?: ExperimentRow[];
  learningCurve?: Array<Record<string, number>>;
  dataSources?: string[];
  note?: string;
}

const kb = (b: number | null | undefined) => (b === null || b === undefined ? "—" : `${(b / 1024).toFixed(0)} KB`);

/**
 * 개발·운영용 모델 정보(STEP 11). 모든 수치는 레지스트리에 등록된 실제 평가 산출물에서 온다.
 * 평가하지 않은 항목은 0이 아니라 「미평가」로 표시하고, Synthetic 결과와 실제 사람 데이터 결과를 구분한다.
 */
export function ClassificationModelsPanel() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: classificationKeys.models(orgId), queryFn: classificationApi.models, retry: false });
  const [selected, setSelected] = useState<string | null>(null);
  if (q.isError) return <Alert tone="danger" title="모델 정보를 불러오지 못했습니다(AI 서버 연결 확인)." />;
  if (!q.data) return <p className="text-sm text-ink-3">모델 정보 불러오는 중…</p>;
  const d = q.data;
  const current = d.models.find((m) => m.modelId === (selected ?? d.activeModelId ?? d.models[0]?.modelId)) ?? null;
  return (
    <div className="flex flex-col gap-6" data-testid="classification-models">
      <Panel title="운동 종류 분류 모델(exercise-classification)" description="자체 구성·학습한 PyTorch 시계열 분류 모델. MediaPipe Pose는 사전 학습 모델을 그대로 사용하고, 이 분류기만 직접 학습했습니다.">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] md:grid-cols-4">
          <Item k="서빙 상태" v={<Badge tone={d.available ? "success" : "neutral"}><span data-testid="model-availability">{d.available ? "사용 가능" : `사용 불가(${d.unavailableReason})`}</span></Badge>} />
          <Item k="서빙 모델" v={d.activeModelId ?? "—"} />
          <Item k="상태" v={d.activeStatus ? MODEL_STATUS_LABEL[d.activeStatus] : "—"} />
          <Item k="패키지 체크섬" v={<span className="font-mono text-[11.5px]">{d.activePackageChecksum ? `${d.activePackageChecksum.slice(0, 16)}…` : "—"}</span>} />
        </dl>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-[13px]" data-testid="model-registry">
            <thead className="text-left text-ink-3">
              <tr>
                {["모델 ID", "버전", "구조", "승격 상태", "학습 데이터", "검증", ""].map((h) => (
                  <th key={h} className="py-2 pr-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.models.map((m) => (
                <tr key={m.modelId} className={m.modelId === current?.modelId ? "bg-primary-50" : undefined}>
                  <td className="py-2 pr-3 font-mono text-[12px]">{m.modelId}</td>
                  <td className="py-2 pr-3">{m.modelVersion ?? "—"}</td>
                  <td className="py-2 pr-3">{m.architecture ?? "—"}</td>
                  <td className="py-2 pr-3">{MODEL_STATUS_LABEL[m.promotionStatus] ?? m.promotionStatus}</td>
                  <td className="py-2 pr-3">{m.trainingDataSource.join(", ")}</td>
                  <td className="py-2 pr-3">{m.verification === "OK" ? <Badge tone="success">체크섬 OK</Badge> : <Badge tone="danger">{m.verification}</Badge>}</td>
                  <td className="py-2 pr-3">
                    <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setSelected(m.modelId)}>
                      평가 보기
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {current ? <ModelEvaluation key={current.modelId} model={current} /> : <p className="text-sm text-ink-3">등록된 모델이 없습니다.</p>}
    </div>
  );
}

function ModelEvaluation({ model }: { model: ClassificationModelEntry }) {
  const ev = (model.evaluation ?? {}) as Evaluation;
  const meta = (model.metadata ?? {}) as Record<string, unknown>;
  const synthetic = model.trainingDataSource.length > 0 && model.trainingDataSource.every((s) => s === "SYNTHETIC");
  const [tab, setTab] = useState<"synthetic" | "real">("synthetic");
  const exps = ev.experiments ?? [];
  const tw = ev.testWindow;
  const parts = meta.participants as Record<string, number> | undefined;
  const recs = meta.recordings as Record<string, number> | undefined;
  const wins = meta.windows as Record<string, number> | undefined;
  return (
    <Panel title={`평가 — ${model.modelId}`} description="Test 데이터는 모델 선택·Early Stopping·Temperature·판정 기준 결정에 사용하지 않았습니다(모두 Validation).">
      <div className="flex flex-col gap-5" data-testid="model-evaluation">
        {synthetic ? (
          <Alert tone="warning" title="SYNTHETIC TRAINING ONLY — NOT VALIDATED FOR REAL HUMAN MOTION CLASSIFICATION">
            {ev.note ?? "Synthetic 데이터에서 측정한 수치이며 실제 사람 운동 분류 성능이 아닙니다."}
          </Alert>
        ) : null}
        <div role="tablist" aria-label="평가 데이터 출처" className="flex gap-2">
          <button type="button" role="tab" aria-selected={tab === "synthetic"} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${tab === "synthetic" ? "bg-primary text-white" : "bg-canvas text-ink-2"}`} onClick={() => setTab("synthetic")}>
            Synthetic 데이터 평가
          </button>
          <button type="button" role="tab" aria-selected={tab === "real"} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${tab === "real" ? "bg-primary text-white" : "bg-canvas text-ink-2"}`} onClick={() => setTab("real")} data-testid="tab-real">
            실제 사람 데이터 평가
          </button>
        </div>
        {tab === "real" ? (
          <Alert tone="info" title={synthetic ? "미평가 — 실제 사람 데이터로 학습·평가한 모델이 없습니다." : "실제 데이터 평가"}>
            {synthetic ? "동의받은 개발용 데이터 또는 라이선스를 확인한 공개 데이터셋으로 학습·평가한 뒤에만 표시합니다(수치를 만들어 내지 않음)." : "아래 Synthetic 탭과 같은 형식으로 표시됩니다."}
          </Alert>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] md:grid-cols-4">
              <Item k="데이터셋" v={`${String(meta.trainingDatasetVersion ?? "—")} (${model.trainingDataSource.join(", ")})`} />
              <Item k="참여자(Train/Val/Test)" v={parts ? `${parts.train}/${parts.validation}/${parts.test}` : "—"} />
              <Item k="Recording(Train/Val/Test)" v={recs ? `${recs.train}/${recs.validation}/${recs.test}` : "—"} />
              <Item k="Window(Train/Val/Test)" v={wins ? `${wins.train}/${wins.validation}/${wins.test}` : "—"} />
              <Item k="구조 · Feature" v={`${model.architecture ?? "—"} · ${String(meta.featureSet ?? "—")}`} />
              <Item k="파라미터 수" v={meta.parameterCount ? Number(meta.parameterCount).toLocaleString() : "—"} />
              <Item k="평가 상태" v={String(meta.evaluationStatus ?? "미평가")} />
              <Item k="참여자 독립 분리" v={meta.participantIndependent ? "예(참여자 단위 Split)" : "아니오"} />
            </dl>

            {exps.length ? (
              <>
                <ChartFrame
                  title="모델별 Test Macro F1 (Dummy vs Random Forest vs LSTM vs 1D CNN)"
                  description="같은 Split·같은 평가 함수. 모델 선택 기준은 Validation Macro F1"
                  source="실험 기록(evaluation-summary.json)"
                  period={String(meta.trainingDatasetVersion ?? "")}
                  height={240}
                  table={{ caption: "실험 비교", columns: ["실험", "종류", "Feature", "Val F1", "Test F1", "Test Acc", "파라미터", "크기", "학습(초)", "추론 ms/Window"], rows: exps.map((e) => [e.id, e.kind, e.featureSet, e.validationMacroF1, e.testMacroF1, e.testAccuracy, e.parameterCount ?? "—", kb(e.modelSizeBytes), e.trainSeconds, e.inferenceMsPerWindow]) }}
                >
                  <BarChart data={exps.map((e) => ({ k: e.id.replace(/^EXP0?/, "E"), test: e.testMacroF1, val: e.validationMacroF1 }))} categoryKey="k" series={[{ key: "val", label: "Validation", color: SERIES[1] }, { key: "test", label: "Test", color: SERIES[0] }]} xLabel="실험" yLabel="Macro F1" yDomain={[0, 1]} />
                </ChartFrame>
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]" data-testid="experiment-table">
                    <thead className="text-left text-ink-3">
                      <tr>
                        {["실험", "종류", "Feature", "Val Macro F1", "Test Macro F1", "Test Accuracy", "파라미터", "모델 크기", "학습 시간", "추론 ms/Window"].map((h) => (
                          <th key={h} className="py-1.5 pr-3 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {exps.map((e) => (
                        <tr key={e.id} className={e.id === ev.selectedExperiment ? "bg-primary-50 font-semibold" : undefined}>
                          <td className="py-1.5 pr-3">{e.id}</td>
                          <td className="py-1.5 pr-3">{e.kind}</td>
                          <td className="py-1.5 pr-3">{e.featureSet}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{num(e.validationMacroF1)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{num(e.testMacroF1)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{num(e.testAccuracy)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{e.parameterCount?.toLocaleString() ?? "—"}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{kb(e.modelSizeBytes)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{e.trainSeconds == null ? "—" : `${e.trainSeconds}s`}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{num(e.inferenceMsPerWindow, 4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-1 text-[11.5px] text-ink-3">굵게 표시한 행이 서빙용으로 선택된 PyTorch 모델입니다. Baseline이 더 높더라도 그대로 기록합니다(서빙 엔진은 PyTorch 모델만 지원).</p>
                </div>
              </>
            ) : (
              <p className="text-sm text-ink-3">실험 비교 기록이 없습니다(미평가).</p>
            )}

            {tw ? (
              <div className="grid gap-5 lg:grid-cols-2">
                <section aria-label="클래스별 성능">
                  <h3 className="text-[15px] font-bold text-navy">Test 클래스별 성능(Window, n={tw.sampleCount})</h3>
                  <p className="text-[12.5px] text-ink-2">
                    Accuracy {num(tw.accuracy)} · Macro P/R/F1 {num(tw.macroPrecision)} / {num(tw.macroRecall)} / {num(tw.macroF1)} · Weighted F1 {num(tw.weightedF1)}
                  </p>
                  <table className="mt-2 w-full text-[12.5px]" data-testid="per-class-table">
                    <thead className="text-left text-ink-3">
                      <tr>
                        {["클래스", "Precision", "Recall", "F1", "Support"].map((h) => (
                          <th key={h} className="py-1 pr-3 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {CLASSIFICATION_CLASSES.map((c) => {
                        const p = tw.perClass[c];
                        return (
                          <tr key={c}>
                            <td className="py-1 pr-3">{CLASS_LABEL[c]}</td>
                            {p && p.support > 0 ? (
                              <>
                                <td className="py-1 pr-3 tabular-nums">{num(p.precision)}</td>
                                <td className="py-1 pr-3 tabular-nums">{num(p.recall)}</td>
                                <td className="py-1 pr-3 tabular-nums">{num(p.f1)}</td>
                                <td className="py-1 pr-3 tabular-nums">{p.support}</td>
                              </>
                            ) : (
                              <td colSpan={4} className="py-1 pr-3 text-ink-3">
                                미평가(평가 데이터 없음)
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </section>
                <ConfusionMatrix labels={tw.confusionMatrix.labels} counts={tw.confusionMatrix.counts} norm={tw.confusionMatrix.rowNormalized} />
              </div>
            ) : null}

            {ev.learningCurve?.length ? (
              <ChartFrame
                title="Learning Curve(선택 모델)"
                description="Train vs Validation Macro F1 — Epoch별 실제 학습 기록"
                source="training-history"
                period={`${ev.learningCurve.length} epochs`}
                legend={[
                  { label: "Train", color: SERIES[0] },
                  { label: "Validation", color: SERIES[1], dashed: true },
                ]}
                height={220}
                table={{ caption: "학습 기록", columns: ["Epoch", "Train Loss", "Val Loss", "Train F1", "Val F1", "LR"], rows: ev.learningCurve.map((h) => [h.epoch!, h.trainLoss!, h.validationLoss!, h.trainMacroF1!, h.validationMacroF1!, h.learningRate!]) }}
              >
                <LineChart data={ev.learningCurve} xKey="epoch" series={[{ key: "trainMacroF1", label: "Train", color: SERIES[0] }, { key: "validationMacroF1", label: "Validation", color: SERIES[1], dashed: true }]} xLabel="Epoch" yLabel="Macro F1" yDomain={[0, 1]} dots />
              </ChartFrame>
            ) : (
              <p className="text-sm text-ink-3">Learning Curve 기록이 패키지에 없습니다(docs/assets/step11 참고).</p>
            )}

            <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-[13px] md:grid-cols-2" data-testid="model-extra-metrics">
              <Item k="Recording 단위(평균 확률 집계)" v={ev.testRecording ? `Accuracy ${num(ev.testRecording.accuracy)} · Macro F1 ${num(ev.testRecording.macroF1)} (n=${ev.testRecording.recordingCount})` : "미평가"} />
              <Item k="참여자별 Accuracy 범위" v={ev.testParticipant ? `${num(ev.testParticipant.accuracyMin)} ~ ${num(ev.testParticipant.accuracyMax)} (표준편차 ${num(ev.testParticipant.accuracyStd)})` : "미평가"} />
              <Item k="촬영 방향별 Accuracy" v={ev.testCaptureView ? Object.entries(ev.testCaptureView).map(([k, v]) => `${k} ${num(v.accuracy)}(n=${v.windowCount})`).join(" · ") : "미평가"} />
              <Item k="점수 보정(Temperature, Validation)" v={ev.calibration ? `T=${num(ev.calibration.temperature)} · ECE ${num(ev.calibration.test.eceBefore)}→${num(ev.calibration.test.eceAfter)} · NLL ${num(ev.calibration.test.nllBefore)}→${num(ev.calibration.test.nllAfter)}` : "미평가"} />
              <Item k="수용 판정(Test)" v={ev.acceptance ? `Coverage ${pct(ev.acceptance.acceptedCoverage)} · 수용 정확도 ${pct(ev.acceptance.acceptedAccuracy)} · 기지 동작 거부 ${pct(ev.acceptance.knownMotionRejectionRate)}` : "미평가"} />
              <Item k="미지원 동작(학습 제외 유형)" v={ev.unknownMotion?.status === "EVALUATED" ? `오수용 ${pct(ev.unknownMotion.falseAcceptanceRate)} · OTHER로 수용 ${pct(ev.unknownMotion.acceptedAsOtherMotionRate)} · 거부 ${pct(ev.unknownMotion.rejectedRate)} (n=${ev.unknownMotion.windowCount}, ${(ev.unknownMotion.heldOutSubtypes ?? []).join(", ")})` : "미평가"} />
              <Item k="재현성(같은 설정 재학습)" v={ev.reproducibility ? (ev.reproducibility.sameWeights ? "가중치 동일" : `가중치 다름(최대 Logit 차 ${num(ev.reproducibility.maxAbsLogitDifferenceValidation, 6)})`) : "미평가"} />
            </dl>
          </>
        )}
      </div>
    </Panel>
  );
}

function ConfusionMatrix({ labels, counts, norm }: { labels: string[]; counts: number[][]; norm: number[][] }) {
  return (
    <section aria-label="혼동 행렬">
      <h3 className="text-[15px] font-bold text-navy">혼동 행렬(Test, 행=실제 · 열=예측)</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="text-[12px]" data-testid="confusion-matrix">
          <thead>
            <tr>
              <th className="p-1" />
              {labels.map((l) => (
                <th key={l} className="p-1 text-left font-medium text-ink-3">
                  {CLASS_LABEL[l as ClassificationClass]?.split("(")[0] ?? l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {counts.map((row, i) => (
              <tr key={labels[i]}>
                <th className="p-1 text-left font-medium text-ink-3">{CLASS_LABEL[labels[i] as ClassificationClass]?.split("(")[0] ?? labels[i]}</th>
                {row.map((v, j) => {
                  const n = norm[i]?.[j] ?? 0;
                  return (
                    <td key={j} className="min-w-14 p-1 text-center tabular-nums" style={{ background: `rgba(22,100,232,${(0.08 + n * 0.8).toFixed(3)})`, color: n > 0.5 ? "#fff" : "#12243B" }}>
                      {v}
                      <span className="block text-[10.5px] opacity-80">{(n * 100).toFixed(0)}%</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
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
