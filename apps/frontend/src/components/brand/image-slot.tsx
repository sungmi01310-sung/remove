import Image from "next/image";
import { cn } from "@/lib/cn";
import { imageAssets, type ImageAssetKey } from "@/lib/image-assets";
import { FigureIllustration } from "./figure-illustration";

/**
 * 사진 자리. 자산이 등록되어 있으면 next/image(반응형 sizes, 고정 비율로 CLS 방지)로,
 * 없으면 같은 비율의 선 그림 일러스트와 "일러스트" 표기를 보여 준다.
 */
export function ImageSlot({ asset, sizes, priority, className, tone = "light", aspect = "aspect-[3/2]", caption = true }: { asset: ImageAssetKey; sizes: string; priority?: boolean; className?: string; tone?: "light" | "dark"; aspect?: string; caption?: boolean }) {
  const a = imageAssets[asset];
  return (
    <figure className={cn("relative overflow-hidden rounded-lg", aspect, className)}>
      {a.src ? (
        <Image src={a.src} alt={a.alt} fill sizes={sizes} priority={priority} className="object-cover" />
      ) : (
        <>
          <FigureIllustration scene={a.fallback} tone={tone} label={`일러스트: ${a.alt}`} className="absolute inset-0" />
          {caption ? (
            <figcaption className={cn("absolute bottom-2 left-2 rounded-sm px-2 py-0.5 text-[11.5px] font-medium", tone === "dark" ? "bg-navy-800/90 text-navy-300" : "bg-white/85 text-ink-2")}>
              일러스트 · 실사 이미지 준비 중
            </figcaption>
          ) : null}
        </>
      )}
    </figure>
  );
}
