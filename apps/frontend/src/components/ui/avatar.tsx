import { cn } from "@/lib/cn";

const palette = ["bg-primary-100 text-primary", "bg-[#e3e8f0] text-navy", "bg-ai-50 text-ai", "bg-warning-50 text-warning"];

/** 사진 대신 이니셜 아바타 (실제 인물 사진을 사용하지 않음) */
export function Avatar({ name, size = "md", className }: { name: string; size?: "sm" | "md" | "lg"; className?: string }) {
  const initial = name.replace(/\[.*?\]|\(.*?\)/g, "").trim().slice(0, 1) || "?";
  const hash = [...name].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const dim = { sm: "size-8 text-xs", md: "size-10 text-sm", lg: "size-14 text-lg" }[size];
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-bold", dim, palette[hash % palette.length], className)}>
      {initial}
    </span>
  );
}
