import { cn } from "@/lib/cn";

export function Skeleton({ className, label }: { className?: string; label?: string }) {
  return (
    <div role={label ? "status" : undefined} aria-label={label} className={cn("animate-pulse rounded-md bg-grid motion-reduce:animate-none", className)} />
  );
}
