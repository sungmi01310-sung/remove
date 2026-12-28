import { cn } from "@/lib/cn";
import { processSteps } from "./content";

const actorStyle: Record<string, string> = {
  치료사: "bg-navy text-white",
  환자: "bg-primary-50 text-primary",
  AI: "bg-ai-50 text-ai",
};

export function HowItWorks() {
  return (
    <section aria-labelledby="how-title" className="border-y border-line bg-canvas py-24">
      <div className="container-page">
        <p className="text-[13px] font-bold tracking-[0.16em] text-primary">HOW IT WORKS</p>
        <h2 id="how-title" className="mt-4 text-section font-[800] tracking-[-0.02em] text-navy">측정에서 검토까지, 다섯 단계</h2>
        <ol className="relative mt-14 grid gap-8 lg:grid-cols-5 lg:gap-6">
          <span aria-hidden className="absolute left-[19px] top-2 hidden h-px w-[calc(100%-38px)] bg-line-strong lg:block" />
          {processSteps.map((s) => (
            <li key={s.no} className="relative grid grid-cols-[40px_minmax(0,1fr)] gap-4 lg:grid-cols-1 lg:gap-5">
              <span className="tabular relative z-10 inline-flex size-10 items-center justify-center rounded-full border-2 border-navy bg-surface text-[15px] font-bold text-navy">{s.no}</span>
              <div className="flex flex-col gap-2">
                <span className={cn("self-start rounded-sm px-2 py-0.5 text-[12px] font-bold", actorStyle[s.actor])}>{s.actor}</span>
                <h3 className="text-[17px] font-bold text-navy">{s.title}</h3>
                <p className="text-[14.5px] leading-relaxed text-ink-2">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
