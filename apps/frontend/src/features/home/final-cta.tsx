import { ButtonLink } from "@/components/ui/button";

export function FinalCta() {
  return (
    <section aria-labelledby="cta-title" className="bg-primary text-white">
      <div className="container-page flex flex-col items-start justify-between gap-8 py-20 lg:flex-row lg:items-center">
        <h2 id="cta-title" className="text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-[800] leading-[1.25] tracking-[-0.02em]">
          재활 관리의 새로운 연결,
          <br />
          RE:MOVE와 함께하세요.
        </h2>
        <div className="flex flex-col gap-3">
          <ButtonLink href="/login#demo" variant="inverse" size="lg" className="px-8">
            데모 체험하기
          </ButtonLink>
          <p className="text-[13px] text-white">가입 없이 가상 데이터로 체험합니다.</p>
        </div>
      </div>
    </section>
  );
}
