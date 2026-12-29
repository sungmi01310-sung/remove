import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { DemoBadge } from "@/components/ui/demo-notice";
import { AdminOverviewReal } from "@/features/admin/admin-members";
import { OperationalSummaryReal } from "@/features/rehab/admin/assignments-real";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { repositories } from "@/repositories";
import { formatDateTime } from "@/utils/format";

export const metadata: Metadata = { title: "운영 요약" };

export default async function AdminHome() {
  const [orgs, users, jobs, models, logs] = await Promise.all([
    repositories.admin.organizations(),
    repositories.admin.users(),
    repositories.admin.aiJobs(),
    repositories.admin.models(),
    repositories.admin.auditLogs(),
  ]);
  const stats = [
    { k: "기관", v: orgs.length, href: "/admin/organizations" },
    { k: "사용자", v: users.length, href: "/admin/users" },
    {
      k: "실패한 AI 작업",
      v: jobs.filter((j) => j.status === "FAILED").length,
      href: "/admin/ai-jobs",
    },
    {
      k: "미평가 모델",
      v: models.filter((m) => m.evaluationCount === 0).length,
      href: "/admin/models",
    },
    {
      k: "접근 거부 (24h)",
      v: logs.filter((l) => l.result === "DENIED").length,
      href: "/admin/audit-logs",
    },
  ];
  return (
    <ModeSwitch
      auth={
        <>
          <PageHeader
            title="운영 요약"
            description="소속 기관의 운영 현황(실제 데이터). 임상 기록은 관리자 화면에 표시하지 않습니다."
          />
          <div className="flex flex-col gap-6">
            <OperationalSummaryReal />
            <AdminOverviewReal />
          </div>
        </>
      }
      demo={
        <>
          <PageHeader
            title="운영 요약"
            description="내부 운영 도구입니다. 임상 기록(측정값·상담 원문)은 관리자 화면에 표시하지 않습니다."
            badges={<DemoBadge />}
          />
          <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-5">
            {stats.map((s) => (
              <Link
                key={s.k}
                href={s.href}
                className="bg-surface px-5 py-4 hover:bg-primary-50/50"
              >
                <dt className="text-[13px] text-ink-2">{s.k}</dt>
                <dd className="tabular font-mono text-2xl font-bold text-navy">
                  {s.v}
                </dd>
              </Link>
            ))}
          </dl>
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel
              title="최근 AI 작업"
              action={
                <Link
                  href="/admin/ai-jobs"
                  className="text-sm font-semibold text-primary"
                >
                  모니터링
                </Link>
              }
            >
              <ul className="divide-y divide-line text-sm">
                {jobs.slice(0, 5).map((j) => (
                  <li key={j.id} className="flex items-center gap-3 py-2">
                    <span className="font-mono text-[12px] text-ink-2">
                      {j.id.slice(-8)}
                    </span>
                    <span className="flex-1">{j.jobType}</span>
                    <StatusBadge kind="job" status={j.status} />
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel
              title="최근 감사 로그"
              action={
                <Link
                  href="/admin/audit-logs"
                  className="text-sm font-semibold text-primary"
                >
                  전체
                </Link>
              }
            >
              <ul className="divide-y divide-line text-sm">
                {logs.slice(0, 5).map((l) => (
                  <li
                    key={l.id}
                    className="flex flex-wrap items-center gap-3 py-2"
                  >
                    <span className="tabular text-ink-2">
                      {formatDateTime(l.at).slice(5)}
                    </span>
                    <span className="font-mono text-[12.5px]">{l.action}</span>
                    <span className="flex-1 text-ink-2">{l.actor}</span>
                    <span
                      className={
                        l.result === "DENIED"
                          ? "font-semibold text-danger"
                          : "text-ink-2"
                      }
                    >
                      {l.result === "DENIED" ? "× 거부" : "✓ 성공"}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        </>
      }
    />
  );
}
