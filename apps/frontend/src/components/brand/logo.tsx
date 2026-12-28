import Link from "next/link";
import { cn } from "@/lib/cn";

/**
 * RE:MOVE 워드마크.
 * - RE: Recovery · Rehabilitation / MOVE: Movement
 * - 콜론은 위아래로 쌓인 두 개의 사각 점으로 그려 "회복(RE)과 움직임(MOVE)을 잇는 연결점"을 표현한다.
 * - 텍스트 기반이므로 축소해도 선명하며, 의료 십자가 같은 상징은 쓰지 않는다.
 */
type Tone = "dark" | "light";
type Size = "sm" | "md" | "lg" | "xl";

const sizes: Record<Size, { text: string; dot: string; gap: string }> = {
  sm: { text: "text-[17px]", dot: "size-[3.5px]", gap: "gap-[3px] mx-[2px]" },
  md: { text: "text-[21px]", dot: "size-[4px]", gap: "gap-[4px] mx-[3px]" },
  lg: { text: "text-[28px]", dot: "size-[5.5px]", gap: "gap-[5px] mx-[3px]" },
  xl: { text: "text-[44px]", dot: "size-[8px]", gap: "gap-[8px] mx-[5px]" },
};

function Colon({ size, tone }: { size: Size; tone: Tone }) {
  const s = sizes[size];
  const color = tone === "dark" ? "bg-primary" : "bg-[#7fb0ff]";
  return (
    <span aria-hidden className={cn("inline-flex translate-y-[0.06em] flex-col self-center", s.gap)}>
      <span className={cn("block", s.dot, color)} />
      <span className={cn("block", s.dot, color)} />
    </span>
  );
}

export interface LogoProps {
  tone?: Tone;
  size?: Size;
  className?: string;
  /** 지정하면 링크로 감싼다 */
  href?: string;
}

export function Logo({ tone = "dark", size = "md", className, href }: LogoProps) {
  const word = (
    <span
      role="img"
      aria-label="RE:MOVE"
      className={cn("inline-flex items-center font-[800] leading-none tracking-[-0.02em]", sizes[size].text, tone === "dark" ? "text-navy" : "text-white", className)}
    >
      <span aria-hidden>RE</span>
      <Colon size={size} tone={tone} />
      <span aria-hidden>MOVE</span>
    </span>
  );
  return href ? (
    <Link href={href} className="inline-flex rounded-sm" aria-label="RE:MOVE 홈">
      {word}
    </Link>
  ) : (
    word
  );
}

/** 흰 배경용 */
export const LogoDark = (props: Omit<LogoProps, "tone">) => <Logo {...props} tone="dark" />;
/** 네이비·사진 배경용 */
export const LogoLight = (props: Omit<LogoProps, "tone">) => <Logo {...props} tone="light" />;

/** 정사각형 축약 마크 (파비콘·사이드바 접힘 상태). "R" + 콜론 */
export function LogoMark({ size = 32, tone = "dark", className }: { size?: number; tone?: Tone; className?: string }) {
  const bg = tone === "dark" ? "#12243B" : "#FFFFFF";
  const fg = tone === "dark" ? "#FFFFFF" : "#12243B";
  const dot = tone === "dark" ? "#7FB0FF" : "#1664E8";
  return (
    <svg role="img" aria-label="RE:MOVE" width={size} height={size} viewBox="0 0 32 32" className={className}>
      <rect width="32" height="32" rx="6" fill={bg} />
      <path d="M8 24V8h7.2c3.3 0 5.3 1.8 5.3 4.6 0 2.1-1.1 3.6-3 4.2L21 24h-3.6l-3.1-6.7H11.2V24H8Zm3.2-9.4h3.8c1.6 0 2.4-.7 2.4-2s-.8-2-2.4-2h-3.8v4Z" fill={fg} />
      <rect x="23" y="13" width="3" height="3" fill={dot} />
      <rect x="23" y="19" width="3" height="3" fill={dot} />
    </svg>
  );
}
