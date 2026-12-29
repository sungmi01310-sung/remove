import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Dialog } from "@/components/ui/dialog";
import { Tabs } from "@/components/ui/tabs";
import { PatientTable } from "@/features/therapist/patient-table";
import { demoPatients } from "@/mocks/patients";
import { demoTherapists } from "@/mocks/therapists";

const search = { value: new URLSearchParams() };
vi.mock("next/navigation", () => ({
  useSearchParams: () => search.value,
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
}));

function TabsHarness() {
  const [v, setV] = useState("a");
  return (
    <Tabs ariaLabel="테스트 탭" value={v} onValueChange={setV} items={[{ id: "a", label: "개요" }, { id: "b", label: "자세 측정" }, { id: "c", label: "운동 기록" }]}>
      {(id) => <p>패널 {id}</p>}
    </Tabs>
  );
}

describe("Tabs", () => {
  it("화살표·Home/End 키로 탭을 이동하고 해당 패널을 보여 준다", async () => {
    render(<TabsHarness />);
    const first = screen.getByRole("tab", { name: "개요" });
    first.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "자세 측정" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("패널 b");
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "운동 기록" })).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "개요" })).toHaveAttribute("aria-selected", "true");
  });
});

function DialogHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>열기</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="확인 대화상자" description="설명">
        <p>내용</p>
      </Dialog>
    </>
  );
}

describe("Dialog", () => {
  it("제목·설명으로 접근성 이름이 연결되고 닫기 버튼으로 닫힌다", async () => {
    render(<DialogHarness />);
    await userEvent.click(screen.getByRole("button", { name: "열기" }));
    const dialog = screen.getByRole("dialog", { name: "확인 대화상자" });
    expect(dialog).toHaveAttribute("open");
    expect(dialog).toHaveAccessibleDescription("설명");
    await userEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    expect(screen.queryByText("내용")).not.toBeInTheDocument();
  });
});

describe("PatientTable (Demo 검색·필터·정렬·페이지네이션)", () => {
  const rows = () => within(screen.getByRole("region", { name: "담당 환자 표" })).getAllByRole("row").slice(1);

  it("페이지네이션: 8명씩 표시하고 다음 페이지로 이동한다", async () => {
    search.value = new URLSearchParams();
    render(<PatientTable patients={demoPatients} therapists={demoTherapists} />);
    expect(rows()).toHaveLength(8);
    await userEvent.click(screen.getByRole("button", { name: "2 페이지" }));
    expect(rows()).toHaveLength(demoPatients.length - 8);
  });

  it("검색어로 환자 코드를 찾는다 (URL ?q= 초기값 포함)", async () => {
    search.value = new URLSearchParams("q=DEMO-P-003");
    render(<PatientTable patients={demoPatients} therapists={demoTherapists} />);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("가상 환자 03");
  });

  it("계획 상태 필터와 결과 없음 상태", async () => {
    search.value = new URLSearchParams();
    render(<PatientTable patients={demoPatients} therapists={demoTherapists} />);
    await userEvent.selectOptions(screen.getByLabelText("재활 계획 상태"), "DRAFT");
    expect(rows().every((r) => r.textContent?.includes("임시 저장"))).toBe(true);
    await userEvent.type(screen.getByRole("searchbox", { name: /검색/ }), "존재하지않음");
    expect(screen.getByText("조건에 맞는 환자가 없습니다")).toBeInTheDocument();
  });

  it("열 머리글로 정렬하고 aria-sort를 갱신한다", async () => {
    search.value = new URLSearchParams();
    render(<PatientTable patients={demoPatients} therapists={demoTherapists} />);
    const header = screen.getByRole("columnheader", { name: /환자 코드/ });
    expect(header).toHaveAttribute("aria-sort", "ascending");
    await userEvent.click(within(header).getByRole("button"));
    expect(header).toHaveAttribute("aria-sort", "descending");
    expect(rows()[0]).toHaveTextContent("DEMO-P-014");
  });
});
