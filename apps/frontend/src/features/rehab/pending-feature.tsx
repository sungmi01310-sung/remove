import Link from "next/link";
import { IntegrationPending } from "@/components/ui/integration-pending";

/**
 * 실제 인증 모드에서 아직 구현되지 않은 기능(AI 분석·상담·리포트·알림 등)을 열었을 때의 화면.
 * STEP 04 시연 데이터·가짜 처리 애니메이션을 실제 모드에 섞지 않고 '분석 기록 없음 · 실제 연동 미완료'를 표시한다.
 */
export function PendingFeature({ title, step, description, links = [] }: { title: string; step: string; description: string; links?: Array<{ href: string; label: string }> }) {
  return (
    <IntegrationPending title={`${title} · 실제 연동 미완료`} step={step}>
      <p>{description}</p>
      <p className="mt-2">기록 없음 — 이 기능은 아직 실제 데이터로 동작하지 않으며, 임의의 분석 결과를 만들지 않습니다. 시연 모드에서는 가상 화면을 볼 수 있습니다.</p>
      {links.length ? (
        <ul className="mt-3 flex flex-wrap gap-3">
          {links.map((l) => (
            <li key={l.href}><Link href={l.href} className="font-semibold text-primary hover:underline">{l.label}</Link></li>
          ))}
        </ul>
      ) : null}
    </IntegrationPending>
  );
}
