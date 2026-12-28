import { privacyPrinciples } from "./content";

export function PrivacySection() {
  return (
    <section aria-labelledby="privacy-title" className="bg-surface py-24 lg:py-32">
      <div className="container-page grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div>
          <p className="text-[13px] font-bold tracking-[0.16em] text-primary">PRIVACY & SAFETY</p>
          <h2 id="privacy-title" className="mt-4 text-section font-[800] tracking-[-0.02em] text-navy">민감한 기록일수록, 원칙을 먼저</h2>
          <p className="mt-5 text-[16px] leading-relaxed text-ink-2">RE:MOVE는 의료기기가 아니며 별도 보안 인증을 받지 않은 포트폴리오 프로젝트입니다. 대신 설계 단계부터 지키는 원칙을 공개합니다.</p>
        </div>
        <dl className="divide-y divide-line border-y border-line">
          {privacyPrinciples.map((p, i) => (
            <div key={p.title} className="grid gap-2 py-7 sm:grid-cols-[48px_minmax(0,1fr)]">
              <dt className="tabular text-sm font-bold text-primary">0{i + 1}</dt>
              <dd>
                <p className="text-[19px] font-bold text-navy">{p.title}</p>
                <p className="mt-2 text-[15.5px] leading-relaxed text-ink-2">{p.body}</p>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
