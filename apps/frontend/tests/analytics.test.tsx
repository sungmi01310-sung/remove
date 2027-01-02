/** STEP 18 기록 통계 화면: API 응답은 테스트용 값이다(실제 집계는 백엔드 DB 테스트와 브라우저 E2E에서 확인). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ANALYTICS_BUCKETS, ANALYTICS_METRICS, ANALYTICS_PERIODS, ANALYTICS_TIMELINE_EVENT_TYPES, COMPARISON_REASONS, type MeasurementAnalytics } from "@remove/shared-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { analyticsApi, analyticsKey } from "@/features/analytics/api";
import { TherapistAnalytics } from "@/features/analytics/dashboards";
import { BUCKET_LABEL, deltaText, EVENT_LABEL, PERIOD_LABEL, REASON_LABEL, UNIT_LABEL, valueText } from "@/features/analytics/labels";
import { MeasurementSection } from "@/features/analytics/measurements";
import { PeriodPicker } from "@/features/analytics/parts";
import { GaitResultsPanel } from "@/features/gait-analysis/gait-results-panel";
import { gaitApi } from "@/features/gait-analysis/api";
import { toAngleRows } from "@/features/pose-estimation/components/exercise-charts";
import { ApiError } from "@/lib/api-client";

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const period = { key: "LAST_30_DAYS" as const, timezone: "Asia/Seoul", from: "2026-12-15", to: "2027-01-13", start: "2026-12-14T15:00:00.000Z", end: "2027-01-13T15:00:00.000Z" };
const metric = ANALYTICS_METRICS.find((m) => m.metricId === "SHOULDER_TILT_DEG")!;
const point = (measuredAt: string, value: number | null) => ({ measuredAt, value, unit: "deg" as const, quality: value === null ? ("INSUFFICIENT" as const) : ("OK" as const), review: "REVIEWED" as const, sourceId: measuredAt, algorithmVersion: "1.0.0" });
const data: MeasurementAnalytics = {
  period, generatedAt: "2027-01-13T03:00:00.000Z", source: "POSTURE", includesUnreviewed: false, metrics: [metric], counts: { sessions: 3, confirmed: 2, pendingReview: 0, rejected: 0, limitedQuality: 0, insufficientQuality: 1 },
  series: [{
    metricId: metric.metricId, group: { key: "FRONT|1|1|||", label: "정면", captureView: "FRONT", protocolVersion: "1", algorithmMajor: "1", exerciseType: null, bodySide: null, walkingMode: null }, totalSessions: 3,
    points: [point("2027-01-01T01:00:00.000Z", 2), point("2027-01-02T01:00:00.000Z", null), point("2027-01-03T01:00:00.000Z", 0)],
    aggregate: { sessions: 2, missing: 1, latest: 0, latestAt: "2027-01-03T01:00:00.000Z", median: 1, min: 0, max: 2, q1: 0.5, q3: 1.5, iqr: 1, mad: 1 },
    change: { status: "COMPARABLE", reasons: [], previous: 2, current: 0, previousAt: null, currentAt: null, delta: -2, percent: null },
  }],
};

beforeEach(() => vi.restoreAllMocks());

describe("표시", () => {
  it("모든 코드에 사용자용 이름이 있다", () => {
    for (const [codes, labels] of [[ANALYTICS_PERIODS, PERIOD_LABEL], [ANALYTICS_BUCKETS, BUCKET_LABEL], [ANALYTICS_TIMELINE_EVENT_TYPES, EVENT_LABEL], [COMPARISON_REASONS, REASON_LABEL], [ANALYTICS_METRICS.map((m) => m.unit), UNIT_LABEL]] as const) for (const c of codes) expect((labels as Record<string, string>)[c]).toBeTruthy();
  });
  it("0은 0으로, 없는 값은 없다고 표시한다", () => {
    expect(valueText(0, "deg", 1)).toBe("0.0°");
    expect(valueText(null, "deg", 1)).toBe("측정값 없음");
    expect(deltaText(null, "deg", 1)).toBe("–");
    expect(valueText(-0.0001, "ratio", 3)).toBe("0.000");
    expect(deltaText(0.01, "deg", 1)).toBe("0.0°");
  });
  it("캐시 키는 기관·사용자·환자·기간이 다르면 다르다", () => {
    const k = (org: string, member: string, id: string, p: "TODAY" | "ALL") => JSON.stringify(analyticsKey({ org, member }, id, "overview", { period: p }));
    expect(new Set([k("a", "m", "p", "ALL"), k("b", "m", "p", "ALL"), k("a", "n", "p", "ALL"), k("a", "m", "q", "ALL"), k("a", "m", "p", "TODAY")]).size).toBe(5);
  });
  it("관절 각도 점을 줄여도 가장 높고 낮은 값과 끊긴 곳이 남는다", () => {
    const n = 5000;
    const smoothedAngle: (number | null)[] = Array.from({ length: n }, (_, i) => 50 + Math.sin(i / 50));
    smoothedAngle[1234] = 150;
    smoothedAngle[3456] = 5;
    smoothedAngle[4000] = null;
    const rows = toAngleRows({ timestampMs: Array.from({ length: n }, (_, i) => i * 33), rawAngle: smoothedAngle, smoothedAngle, angularVelocity: smoothedAngle } as never, 600);
    expect(rows.length).toBeLessThanOrEqual(602);
    const v = rows.map((r) => r.smoothed);
    expect([v.includes(150), v.includes(5), v.includes(null)]).toEqual([true, true, true]);
  });
});

describe("화면", () => {
  it("측정값 없음과 산술 차이를 보여 주고 좋고 나쁨을 말하지 않는다", () => {
    wrap(<MeasurementSection data={data} filter={{ period: "LAST_30_DAYS" }} />);
    expect(screen.getAllByText("측정값 없음").length).toBeGreaterThan(0);
    expect(screen.getByText("-2.0°")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/개선|악화|호전|NaN/);
  });
  it("값이 없으면 그래프 대신 안내를 보여 준다", () => {
    wrap(<MeasurementSection data={{ ...data, series: [] }} filter={{ period: "TODAY" }} />);
    expect(screen.getByText("이 기간에 표시할 확정 측정값이 없습니다")).toBeInTheDocument();
  });
  it("동의가 없어 비운 값은 기록이 없는 것과 다르게 안내하고, 결과 상세를 불러오지 않는다", async () => {
    const { unmount } = wrap(<MeasurementSection data={{ ...data, series: [], valuesHidden: true }} filter={{ period: "TODAY" }} />);
    expect(screen.getByText("환자 동의가 없어 측정값을 표시하지 않습니다")).toBeTruthy();
    expect(screen.queryByText(/확정 측정값이 없습니다/)).toBeNull();
    unmount();
    const row = { id: "g1", valuesHidden: true, createdAt: "2027-01-01T01:00:00.000Z", captureView: "LEFT_SIDE", walkingDirection: "IMAGE_LEFT_TO_RIGHT", walkingMode: "OVERGROUND", qualityStatus: "VALID", estimatedStepCount: null, cadenceStepsPerMin: null, reviewStatus: "REVIEWED", publication: "PUBLISHED" };
    vi.spyOn(gaitApi, "forPatient").mockResolvedValue({ items: [row as never], page: 1, limit: 20, total: 1 });
    const detail = vi.spyOn(gaitApi, "detail");
    wrap(<GaitResultsPanel patientId="p" isTherapist />);
    expect(await screen.findByText("환자 동의가 없어 측정값을 표시하지 않습니다")).toBeTruthy();
    expect(screen.queryByText("미확정")).toBeNull();
    expect((screen.getByRole("button", { name: "보기" }) as HTMLButtonElement).disabled).toBe(true);
    expect(detail).not.toHaveBeenCalled();
  });
  it("직접 고른 기간은 앞뒤가 맞아야 적용된다", () => {
    const onChange = vi.fn();
    render(<PeriodPicker value={{ period: "LAST_30_DAYS" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("기간"), { target: { value: "CUSTOM" } });
    fireEvent.change(screen.getByLabelText("시작일"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("종료일"), { target: { value: "2027-01-01" } });
    expect(screen.getByRole("button", { name: "적용" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("종료일"), { target: { value: "2027-01-12" } });
    fireEvent.click(screen.getByRole("button", { name: "적용" }));
    expect(onChange).toHaveBeenCalledWith({ period: "CUSTOM", from: "2027-01-10", to: "2027-01-12" });
  });
  it("권한 오류는 가짜 숫자로 바꾸지 않는다", async () => {
    vi.spyOn(analyticsApi, "therapist").mockRejectedValue(new ApiError({ status: 403, code: "FORBIDDEN", message: "권한이 없습니다", requestId: null }));
    wrap(<TherapistAnalytics />);
    await waitFor(() => expect(screen.getByText("권한이 없습니다")).toBeInTheDocument());
  });
});
