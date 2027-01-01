import type { ReactNode } from "react";

/** <dl> 안의 이름·값 한 쌍 */
export function DescriptionItem({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div>
      <dt className="text-ink-3">{k}</dt>
      <dd className="text-ink">{v}</dd>
    </div>
  );
}
