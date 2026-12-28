import { Check } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";

const patientItems = ["운동 계획 확인", "AI 운동 기록", "자세 측정", "수행 기록 조회"];
const therapistItems = ["담당 환자 관리", "재활 계획 등록", "치료 일지 작성 지원", "측정값 및 수행 결과 비교"];

/** 환자 화면(모바일 미리보기)과 치료사 화면(데이터 테이블 미리보기)을 실제 UI 구조로 보여 준다 */
export function SolutionsSection() {
  return (
    <section aria-labelledby="solutions-title" className="bg-surface py-24 lg:py-32">
      <div className="container-page">
        <p className="text-[13px] font-bold tracking-[0.16em] text-primary">SOLUTIONS</p>
        <h2 id="solutions-title" className="mt-4 max-w-2xl text-section font-[800] tracking-[-0.02em] text-navy">같은 기록을, 각자에게 필요한 방식으로</h2>

        <div className="mt-14 grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
          {/* 환자 */}
          <article className="flex flex-col gap-8 rounded-lg border border-line bg-[#f3f7fd] p-8 lg:p-10">
            <div>
              <p className="text-sm font-bold text-primary">환자</p>
              <h3 className="mt-2 text-2xl font-bold text-navy">오늘 할 운동이 한눈에</h3>
              <p className="mt-2 text-[15.5px] leading-relaxed text-ink-2">큰 글씨와 한 화면 한 행동. 무엇을 몇 번 하면 되는지만 보여 줍니다.</p>
            </div>
            <div aria-hidden className="mx-auto w-full max-w-[300px] rounded-[20px] border-[6px] border-navy bg-surface p-4 shadow-md">
              <p className="text-[12px] font-semibold text-ink-2">12월 28일 월요일</p>
              <p className="mt-1 text-[17px] font-bold text-navy">오늘의 운동 3개</p>
              <div className="mt-3 h-1.5 rounded-sm bg-grid"><div className="h-full w-1/3 rounded-sm bg-primary" /></div>
              <p className="mt-1 text-[11.5px] text-ink-2">3개 중 1개 완료</p>
              <ul className="mt-3 flex flex-col divide-y divide-line text-[13px]">
                <li className="flex items-center justify-between py-2.5"><span className="text-ink-3 line-through">팔꿈치 굽힘 3×10</span><span className="text-success">✓</span></li>
                <li className="flex items-center justify-between py-2.5"><span className="font-semibold text-ink">어깨 옆으로 들기 2×8</span><span className="rounded-sm bg-primary px-2 py-1 text-[11px] font-bold text-white">시작</span></li>
                <li className="flex items-center justify-between py-2.5"><span className="text-ink">한 발 서기 3×20초</span><span className="text-ink-3">대기</span></li>
              </ul>
            </div>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              {patientItems.map((i) => (
                <li key={i} className="flex items-center gap-2 text-[15px] font-medium text-ink"><Check aria-hidden className="size-4 text-primary" />{i}</li>
              ))}
            </ul>
            <ButtonLink href="/patient" variant="secondary" className="self-start">환자 화면 데모</ButtonLink>
          </article>

          {/* 치료사 */}
          <article className="flex flex-col gap-8 rounded-lg bg-navy p-8 text-white lg:p-10">
            <div>
              <p className="text-sm font-bold text-[#9cc0ff]">치료사</p>
              <h3 className="mt-2 text-2xl font-bold">방문 사이의 기록을 비교하고 결정</h3>
              <p className="mt-2 text-[15.5px] leading-relaxed text-[#c9d6e8]">환자별 수행 현황, 측정 변화, 검토 대기 기록을 업무 순서대로 정리합니다.</p>
            </div>
            <div aria-hidden className="overflow-hidden rounded-lg bg-surface text-[12.5px] text-ink shadow-lg">
              <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                <span className="font-bold text-navy">담당 환자</span>
                <span className="text-ink-2">14명 · 검토 대기 5건</span>
              </div>
              <table className="w-full text-left">
                <thead className="bg-canvas text-ink-2"><tr><th className="px-4 py-2 font-semibold">환자 코드</th><th className="px-2 py-2 font-semibold">계획</th><th className="px-2 py-2 text-right font-semibold">최근 7일</th><th className="px-4 py-2 text-right font-semibold">측정</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {[["DEMO-P-001", "진행 중", "4/5", "12.21"], ["DEMO-P-002", "진행 중", "3/5", "12.16"], ["DEMO-P-003", "진행 중", "5/5", "12.25"], ["DEMO-P-004", "임시 저장", "—", "12.23"]].map((r) => (
                    <tr key={r[0]}><td className="px-4 py-2 font-mono">{r[0]}</td><td className="px-2 py-2">{r[1]}</td><td className="tabular px-2 py-2 text-right">{r[2]}</td><td className="tabular px-4 py-2 text-right">{r[3]}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              {therapistItems.map((i) => (
                <li key={i} className="flex items-center gap-2 text-[15px] font-medium"><Check aria-hidden className="size-4 text-[#7fb0ff]" />{i}</li>
              ))}
            </ul>
            <ButtonLink href="/therapist" variant="inverse" className="self-start">치료사 화면 데모</ButtonLink>
          </article>
        </div>
      </div>
    </section>
  );
}
