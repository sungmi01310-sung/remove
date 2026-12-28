import { ImageSlot } from "@/components/brand/image-slot";

const flow = [
  { k: "치료실", t: "같은 조건으로 측정합니다", b: "초기 자세와 관절 각도를 기록해 이후 모든 변화의 기준으로 삼습니다." },
  { k: "일상", t: "집에서도 기록이 이어집니다", b: "치료사가 등록한 운동을 카메라 앞에서 수행하면 횟수와 움직임 범위가 남습니다." },
  { k: "다시 치료실", t: "치료사가 흐름을 봅니다", b: "방문 사이의 수행 기록을 한 화면에서 비교하고 다음 계획을 결정합니다." },
];

export function ServiceIntro() {
  return (
    <section aria-labelledby="intro-title" className="bg-surface py-24 lg:py-32">
      <div className="container-page grid gap-14 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:gap-20">
        <div className="flex flex-col gap-10">
          <div>
            <p className="text-[13px] font-bold tracking-[0.16em] text-primary">SERVICE</p>
            <h2 id="intro-title" className="mt-4 text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-[800] leading-[1.25] tracking-[-0.02em] text-navy">
              치료실에서 시작된 재활의 기록을
              <br />
              일상까지 연결합니다.
            </h2>
            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-ink-2">
              재활 운동의 대부분은 치료실 밖에서 이루어집니다. RE:MOVE는 그 시간을 측정 가능한 기록으로 바꿔, 치료사와 환자가 같은 데이터를 보며 대화할 수 있게 합니다.
            </p>
          </div>
          <ol className="flex flex-col">
            {flow.map((f, i) => (
              <li key={f.k} className="grid grid-cols-[72px_minmax(0,1fr)] gap-4 border-t border-line py-6 last:border-b">
                <span className="tabular text-sm font-bold text-primary">0{i + 1}<span className="ml-2 font-semibold text-ink-2">{f.k}</span></span>
                <div>
                  <h3 className="text-[19px] font-bold text-navy">{f.t}</h3>
                  <p className="mt-1.5 text-[15.5px] leading-relaxed text-ink-2">{f.b}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className="relative grid grid-cols-6 gap-4 self-start">
          <ImageSlot asset="clinicSpace" sizes="(min-width: 1024px) 40vw, 100vw" aspect="aspect-[4/5]" className="col-span-6 sm:col-span-4" />
          <div className="col-span-6 flex flex-col justify-end gap-4 sm:col-span-2">
            <ImageSlot asset="homeExercise" sizes="(min-width: 1024px) 18vw, 100vw" aspect="aspect-[3/4]" caption={false} />
            <p className="text-[13px] leading-relaxed text-ink-2">치료실과 집, 두 공간의 기록이 하나의 타임라인으로 이어집니다.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
