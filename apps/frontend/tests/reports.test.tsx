import { type ReportContent, REPORT_SCHEMA_VERSION } from "@remove/shared-types";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ReportDocument } from "@/features/reports/report-document";

const point = (day: string, value: number | null, limited = false) => ({ at: `${day}T01:00:00.000Z`, day, value, limited });
const content: ReportContent = {
  schemaVersion: REPORT_SCHEMA_VERSION,
  title: "자세 분석 리포트",
  sections: [
    {
      type: "POSTURE",
      title: "자세 분석",
      elements: [
        { type: "LINE_CHART", metricId: "SHOULDER_TILT_DEG", title: "어깨 기울기", subtitle: "정면 · 도", unit: "deg", precision: 1, refs: [1, 2, 3], points: [point("2026-12-01", 5.9), point("2026-12-05", null), point("2026-12-09", 4.4, true)] },
        { type: "TABLE", caption: "측정값", columns: [{ label: "항목", align: "left" }, { label: "최근", align: "right" }], rows: [["골반 기울기", "측정값 없음"]] },
        { type: "PARAGRAPH", label: "치료사 의견", text: "<img src=x onerror=alert(1)> 다음 방문 때 비교", origin: "THERAPIST", refs: [] },
        { type: "PARAGRAPH", label: null, text: "승인된 정리", origin: "AI_ASSISTED", refs: [4] },
      ],
    },
  ],
};

describe("리포트 미리보기", () => {
  it("값이 없는 측정은 점을 찍지 않고 선도 잇지 않는다", () => {
    render(<ReportDocument content={content} />);
    const chart = screen.getByRole("img", { name: "어깨 기울기 변화" });
    expect(chart.querySelectorAll("circle")).toHaveLength(2);
    expect(chart.querySelector("path")).toBeNull();
    expect(within(chart as unknown as HTMLElement).getByText("5.9°")).toBeInTheDocument();
    expect(screen.getByText("측정값 없음")).toBeInTheDocument();
  });

  it("입력된 HTML은 글자로만 보이고, AI가 도운 글과 출처 번호를 표시한다", () => {
    const { container } = render(<ReportDocument content={content} />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
    expect(screen.getByText("AI 보조")).toBeInTheDocument();
    expect(screen.getByText("[4]", { exact: false })).toBeInTheDocument();
  });
});
