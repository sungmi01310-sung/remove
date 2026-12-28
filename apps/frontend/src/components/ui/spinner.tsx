import { cn } from "@/lib/cn";

export function Spinner({ size = "md", label = "불러오는 중", className }: { size?: "sm" | "md" | "lg"; label?: string; className?: string }) {
  const dim = { sm: "size-4 border-2", md: "size-6 border-2", lg: "size-10 border-[3px]" }[size];
  return (
    <span role={label ? "status" : undefined} className={cn("inline-flex items-center gap-2", className)}>
      <span aria-hidden className={cn("inline-block animate-spin rounded-full border-current border-r-transparent motion-reduce:animate-none", dim)} />
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}
