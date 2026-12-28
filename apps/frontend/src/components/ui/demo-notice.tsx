import { FlaskConical } from "lucide-react";
import { cn } from "@/lib/cn";
import { Badge } from "./badge";

/** 시연용 가상 데이터임을 알리는 표식. 데모 데이터를 보여주는 모든 화면에 사용한다. */
export function DemoBadge({ className, label = "시연 데이터" }: { className?: string; label?: string }) {
  return (
    <Badge tone="demo" className={className} icon={<FlaskConical aria-hidden className="size-3.5" />}>
      {label}
    </Badge>
  );
}

export function DemoNotice({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-md border border-[#f1d98f] bg-[#fffbeb] px-3 py-2 text-[13px] leading-relaxed text-[#5c3b00]", className)}>
      <FlaskConical aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children ?? "가상의 시연 데이터입니다. 실제 사람의 측정 결과나 AI 추론 결과가 아닙니다."}</span>
    </p>
  );
}

/** 측정·AI 화면 하단 고정 면책 문구 (docs/07 §3 Disclaimer) */
export function Disclaimer({ className }: { className?: string }) {
  return (
    <p className={cn("text-[13px] leading-relaxed text-ink-2", className)}>
      참고용 측정값이며 의학적 진단이 아닙니다. 수치의 해석과 운동 계획은 담당 치료사가 결정합니다.
    </p>
  );
}
