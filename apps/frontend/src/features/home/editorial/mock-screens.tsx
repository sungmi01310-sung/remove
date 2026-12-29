/**
 * 홈 "앱 화면" 미리보기용 미니 목업. 실제 데이터가 아닌 시연용 가상 화면이며, 화면마다 그 사실을 표시한다.
 * 장식 목적이므로 스크린리더에는 캡션(figcaption)만 읽히도록 aria-hidden 처리한다.
 */
import { cn } from "@/lib/cn";

function Frame({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div aria-hidden className={cn("relative h-[230px] overflow-hidden rounded-[14px] border border-black/10 bg-white p-4 text-[11px] text-[#111] shadow-[0_12px_40px_-24px_rgba(0,0,0,0.35)]", className)}>
      {children}
      <span className="absolute bottom-2 right-3 text-[9.5px] font-medium text-[#8a8a8a]">시연용 가상 화면</span>
    </div>
  );
}

export function MeasureScreen() {
  return (
    <Frame>
      <p className="text-[10px] font-semibold text-[#8a8a8a]">초기 측정 · 정면</p>
      <p className="mt-1 text-[13px] font-bold leading-snug">어떤 움직임을
        <br />
        측정할까요?</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {[
          ["어깨 외전", true],
          ["골반 기울기", true],
          ["무릎 굴곡", false],
        ].map(([label, on]) => (
          <div key={String(label)} className={cn("flex items-center gap-2 rounded-md border px-2 py-1.5", on ? "border-primary bg-primary-50" : "border-black/10")}>
            <span className={cn("size-3 rounded-[3px] border", on ? "border-primary bg-primary" : "border-black/25")} />
            <span className="font-semibold">{label}</span>
          </div>
        ))}
      </div>
    </Frame>
  );
}

export function CompareScreen() {
  const rows = [
    ["어깨 외전", "64°", "72°"],
    ["골반 기울기", "3.1°", "2.4°"],
    ["무릎 굴곡", "98°", "105°"],
    ["유효 프레임", "88%", "94%"],
  ];
  return (
    <Frame>
      <p className="text-[13px] font-bold">이전 측정과 비교</p>
      <p className="text-[10px] text-[#8a8a8a]">같은 촬영 조건 기준</p>
      <table className="mt-3 w-full border-separate border-spacing-y-1">
        <thead>
          <tr className="text-[10px] text-[#8a8a8a]">
            <th className="text-left font-medium">항목</th>
            <th className="text-right font-medium">1주차</th>
            <th className="text-right font-medium">4주차</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {rows.map(([k, a, b]) => (
            <tr key={k}>
              <td className="font-semibold">{k}</td>
              <td className="text-right text-[#6b6b6b]">{a}</td>
              <td className="text-right font-bold">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Frame>
  );
}

export function RepetitionScreen() {
  const bars = [38, 52, 61, 58, 74, 86];
  return (
    <Frame>
      <p className="text-[10px] font-semibold text-[#8a8a8a]">홈 운동 · 팔꿈치 굽힘</p>
      <p className="mt-1 text-[13px] font-bold">이번 주 수행 기록</p>
      <p className="tabular mt-2 text-[24px] font-extrabold leading-none">
        42<span className="ml-1 text-[11px] font-semibold text-[#8a8a8a]">/ 60회</span>
      </p>
      <div className="mt-3 flex h-[78px] items-end gap-1.5">
        {bars.map((h, i) => (
          <div key={i} className={cn("flex-1 rounded-t-[3px]", i === bars.length - 1 ? "bg-primary" : "bg-[#d9d9d6]")} style={{ height: `${h}%` }} />
        ))}
      </div>
    </Frame>
  );
}

export function ReviewScreen() {
  return (
    <Frame>
      <p className="text-[13px] font-bold">치료사 검토</p>
      <p className="text-[10px] text-[#8a8a8a]">AI 기록은 초안 · 승인 후 확정</p>
      <div className="mt-3 rounded-lg border border-black/10 p-2.5">
        <p className="font-semibold">반복 운동 6세트 완료</p>
        <p className="mt-0.5 text-[10px] text-[#6b6b6b]">유효 프레임 94% · 각도 범위 기록됨</p>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <span className="rounded-md border border-black/15 py-1.5 text-center font-semibold">수정 요청</span>
        <span className="rounded-md bg-primary py-1.5 text-center font-semibold text-white">검토 완료</span>
      </div>
    </Frame>
  );
}

export function PlanScreen() {
  return (
    <Frame>
      <p className="text-[13px] font-bold">재활 프로그램 등록</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {[
          ["스쿼트", "3세트 × 10회"],
          ["어깨 외전", "2세트 × 12회"],
          ["한 발 서기", "3세트 × 30초"],
        ].map(([n, v]) => (
          <div key={n} className="flex items-center justify-between rounded-md bg-[#f2f2f0] px-2.5 py-1.5">
            <span className="font-semibold">{n}</span>
            <span className="tabular text-[#6b6b6b]">{v}</span>
          </div>
        ))}
      </div>
      <span className="mt-3 block rounded-md bg-primary py-1.5 text-center font-semibold text-white">환자에게 공개</span>
    </Frame>
  );
}

export function PipelineScreen() {
  const steps = ["PENDING", "QUEUED", "RUNNING", "SUCCEEDED"];
  return (
    <Frame>
      <p className="text-[13px] font-bold">AI 작업 상태</p>
      <p className="text-[10px] text-[#8a8a8a]">비동기 처리 · 상태 자동 갱신</p>
      <ol className="mt-3 flex flex-col gap-1.5">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={cn("size-2.5 rounded-full", i < 3 ? "bg-primary" : "border border-primary bg-white")} />
            <span className={cn("font-mono text-[10.5px]", i === 2 ? "font-bold" : "text-[#6b6b6b]")}>{s}</span>
          </li>
        ))}
      </ol>
    </Frame>
  );
}
