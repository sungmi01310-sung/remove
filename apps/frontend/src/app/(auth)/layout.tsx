import { ImageSlot } from "@/components/brand/image-slot";
import { Logo } from "@/components/brand/logo";

/** 좌우 분할: 좌측 브랜드 비주얼(데스크톱), 우측 폼 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-navy p-12 text-white lg:flex">
        <Logo href="/" tone="light" size="lg" />
        <div className="relative mx-auto w-full max-w-lg">
          <ImageSlot asset="authVisual" tone="dark" sizes="45vw" aspect="aspect-[4/3.6]" />
        </div>
        <div>
          <p className="text-[clamp(1.75rem,1.2rem+1.4vw,2.5rem)] font-[800] leading-[1.25] tracking-[-0.02em]">
            다시 움직이는 일상,
            <br />
            AI로 연결하다.
          </p>
          <p className="mt-3 text-[15px] text-[#c9d6e8]">Move Better, Live Better.</p>
        </div>
      </aside>
      <main id="main" className="flex flex-col bg-surface">
        <div className="flex h-16 items-center px-6 lg:hidden">
          <Logo href="/" size="md" />
        </div>
        <div className="flex flex-1 items-start justify-center px-5 py-10 sm:px-8 lg:items-center lg:py-16">
          <div className="w-full max-w-[440px]">{children}</div>
        </div>
      </main>
    </div>
  );
}
