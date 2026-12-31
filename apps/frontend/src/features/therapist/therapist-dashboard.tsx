import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { AIProcessingTimeline } from "@/components/ai/ai-processing-timeline";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge, statusLabel } from "@/components/ui/status-badge";
import type { AIJobRecord, ConsultationRecord, MotionSessionDetail, PatientRecord, PostureAssessmentDetail, ScheduleItem, TherapyNoteRecord } from "@/types/domain";
import { formatDateTime, formatMonthDay, formatTime } from "@/utils/format";
import { ScheduleAgenda } from "../patient/schedule-agenda";

const JOB_LABEL: Record<AIJobRecord["jobType"], string> = {
  POSTURE_ANALYSIS: "자세 분석", MOTION_ANALYSIS: "운동 분석", GAIT_ANALYSIS: "보행 분석", TRANSCRIPTION: "음성 인식", NOTE_GENERATION: "일지 초안", KNOWLEDGE_INDEXING: "문서 색인", KNOWLEDGE_EMBEDDING_REBUILD: "문서 재색인", KNOWLEDGE_ANSWER_GENERATION: "근거 답변 생성", AGENT_WORKFLOW_RUN: "Copilot 요청", AGENT_WORKFLOW_RESUME: "Copilot 검토 반영", REPORT_GENERATION: "리포트 생성", PIPELINE_CHECK: "파이프라인 점검", POSE_ESTIMATION: "서버 자세 추론(테스트)", EXERCISE_CLASSIFICATION: "운동 종류 분류",
};

export interface TherapistDashboardProps {
  patients: PatientRecord[];
  schedules: ScheduleItem[];
  notes: TherapyNoteRecord[];
  consultations: ConsultationRecord[];
  sessions: MotionSessionDetail[];
  posture: PostureAssessmentDetail[];
  jobs: AIJobRecord[];
  todayKey: string;
}

/** 치료사 대시보드 — 시연용 가상 수치. 같은 크기 카드 반복 대신 지표 띠 + 업무 영역 분할 */
export function TherapistDashboard({ patients, schedules, notes, consultations, sessions, posture, jobs, todayKey }: TherapistDashboardProps) {
  const mine = patients.filter((p) => p.therapistName === "데모 치료사 A1");
  const todays = schedules.filter((s) => formatMonthDay(s.scheduledAt) === todayKey);
  const upcomingConsults = schedules.filter((s) => s.kind === "CONSULTATION" && s.status === "SCHEDULED");
  const reviewQueue = [
    ...notes.filter((n) => n.status === "DRAFT" || n.status === "PENDING_REVIEW").map((n) => ({ id: n.id, href: `/therapist/notes/${n.id}`, kind: "치료 일지", title: `${n.patientName} 상담 일지`, status: statusLabel("note", n.status), at: n.createdAt })),
    { id: "report-1", href: "/therapist/reports/0de30000-0000-7000-800e-000000000001", kind: "리포트", title: "가상 환자 01 · 12월 종합 리포트", status: "검토 대기", at: "2026-12-27T23:40:00.000Z" },
    ...consultations.filter((c) => c.sttStatus === "FAILED").map((c) => ({ id: c.id, href: `/therapist/consultations/${c.id}`, kind: "상담", title: `${c.patientName} 음성 인식 실패`, status: "확인 필요", at: c.startedAt ?? c.scheduledAt })),
  ];
  const weekDone = mine.reduce((a, p) => a + p.recentSessions.completed, 0);
  const weekPlanned = mine.reduce((a, p) => a + p.recentSessions.planned, 0);
  const activeJobs = jobs.filter((j) => j.status === "RUNNING" || j.status === "QUEUED").length;
  const failedJobs = jobs.filter((j) => j.status === "FAILED").length;

  const stats = [
    { label: "담당 환자", value: `${mine.length}명`, sub: `전체 기관 ${patients.length}명` },
    { label: "예정된 상담", value: `${upcomingConsults.length}건`, sub: `오늘 ${todays.filter((t) => t.kind === "CONSULTATION").length}건` },
    { label: "검토 대기 기록", value: `${reviewQueue.length}건`, sub: "일지·리포트·실패 작업" },
    { label: "최근 7일 운동 수행", value: `${weekDone}/${weekPlanned}회`, sub: "담당 환자 합계 (완료/계획)" },
    { label: "AI 작업", value: `${activeJobs}건 진행`, sub: `실패 ${failedJobs}건` },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="업무 지표 (시연용 가상 수치)" className="rounded-lg border border-line bg-surface">
        <div className="flex items-center justify-between border-b border-line px-5 py-2.5">
          <p className="text-[13px] font-semibold text-ink-2">오늘의 업무 현황</p>
          <DemoBadge label="시연용 가상 수치" />
        </div>
        <dl className="grid grid-cols-2 divide-line sm:grid-cols-3 xl:grid-cols-5 xl:divide-x">
          {stats.map((s) => (
            <div key={s.label} className="px-5 py-4">
              <dt className="text-[13px] text-ink-2">{s.label}</dt>
              <dd className="tabular mt-0.5 text-2xl font-bold text-navy">{s.value}</dd>
              <dd className="text-[12.5px] text-ink-3">{s.sub}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="queue-title" className="rounded-lg border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-5 py-3">
              <h2 id="queue-title" className="text-[16px] font-bold text-navy">검토 대기</h2>
              <Link href="/therapist/notes" className="inline-flex items-center gap-1 text-sm font-semibold text-primary">치료 일지 <ArrowRight aria-hidden className="size-4" /></Link>
            </div>
            <ul className="divide-y divide-line">
              {reviewQueue.map((q) => (
                <li key={q.id}>
                  <Link href={q.href} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-primary-50/40">
                    <Badge tone={q.kind === "상담" ? "danger" : q.kind === "치료 일지" ? "ai" : "warning"}>{q.kind}</Badge>
                    <span className="min-w-[12rem] flex-1 text-[14.5px] font-medium text-ink">{q.title}</span>
                    <span className="text-[13px] text-ink-2">{q.status}</span>
                    <span className="tabular text-[13px] text-ink-3">{formatDateTime(q.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="recent-ex" className="rounded-lg border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-5 py-3">
              <h2 id="recent-ex" className="text-[16px] font-bold text-navy">최근 운동 수행 현황</h2>
              <Link href="/therapist/exercise-records" className="text-sm font-semibold text-primary">전체</Link>
            </div>
            <div className="overflow-x-auto" role="region" aria-label="최근 운동 수행 표" tabIndex={0}>
              <table className="w-full min-w-[620px] text-left text-sm">
                <caption className="sr-only">환자별 최근 운동 수행</caption>
                <thead className="bg-canvas text-[12.5px] text-ink-2"><tr><th scope="col" className="px-5 py-2">환자</th><th scope="col" className="px-3 py-2">프로그램</th><th scope="col" className="px-3 py-2 text-right">최근 7일</th><th scope="col" className="px-3 py-2">최근 세션</th><th scope="col" className="px-5 py-2">계획</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {mine.filter((p) => p.recentSessions.planned > 0).slice(0, 6).map((p) => (
                    <tr key={p.id}>
                      <td className="px-5 py-2.5"><Link href={`/therapist/patients/${p.id}`} className="font-semibold text-primary hover:underline">{p.displayName}</Link> <span className="font-mono text-[12px] text-ink-2">{p.patientCode}</span></td>
                      <td className="px-3 py-2.5 text-ink-2">{p.programArea}</td>
                      <td className="tabular px-3 py-2.5 text-right">{p.recentSessions.completed}/{p.recentSessions.planned}회</td>
                      <td className="tabular px-3 py-2.5 text-ink-2">{p.lastSessionAt ? formatDateTime(p.lastSessionAt) : "—"}</td>
                      <td className="px-5 py-2.5">{p.planStatus ? <StatusBadge kind="plan" status={p.planStatus} /> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="recent-measure" className="rounded-lg border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-5 py-3">
              <h2 id="recent-measure" className="text-[16px] font-bold text-navy">최근 측정 기록</h2>
              <Link href="/therapist/assessments" className="text-sm font-semibold text-primary">전체</Link>
            </div>
            <ul className="divide-y divide-line">
              {[...posture].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)).slice(0, 4).map((a) => (
                <li key={a.id}>
                  <Link href={`/therapist/assessments/${a.id}`} className="flex flex-wrap items-center gap-x-4 px-5 py-3 text-sm hover:bg-primary-50/40">
                    <span className="tabular w-36 text-ink-2">{formatDateTime(a.capturedAt)}</span>
                    <span className="flex-1 font-medium text-ink">{patients.find((p) => p.id === a.patientId)?.displayName} · {a.captureDirection === "FRONT" ? "정면" : a.captureDirection === "SIDE" ? "측면" : "후면"} 자세</span>
                    <StatusBadge kind={"metric"} status={a.validFrameRatio >= 0.8 ? "VALID" : "LOW_CONFIDENCE"} />
                  </Link>
                </li>
              ))}
            </ul>
            <p className="px-5 pb-3 text-[12px] text-ink-3">최근 세션 {sessions.length}건 · 출처: 시연용 가상 데이터</p>
          </section>
        </div>

        <div className="flex flex-col gap-6">
          <section aria-labelledby="today-sched" className="rounded-lg border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 id="today-sched" className="text-[16px] font-bold text-navy">날짜별 일정</h2>
              <Link href="/therapist/schedule" className="text-sm font-semibold text-primary">일정 관리</Link>
            </div>
            <div className="mt-3">
              <ScheduleAgenda items={schedules.filter((s) => s.kind !== "EXERCISE" && s.status === "SCHEDULED").slice(0, 6)} showPatient />
            </div>
          </section>
          <section aria-labelledby="jobs-title" className="rounded-lg border border-line bg-surface p-5">
            <h2 id="jobs-title" className="text-[16px] font-bold text-navy">AI 작업 진행 상태</h2>
            <p className="text-[12.5px] text-ink-2">시연 목록 · 실패는 실패로 표시합니다</p>
            <AIProcessingTimeline
              className="mt-4"
              label="최근 AI 작업"
              steps={jobs.slice(0, 5).map((j) => ({
                id: j.id,
                label: `${JOB_LABEL[j.jobType]} · ${j.status}`,
                status: j.status === "SUCCEEDED" ? "done" : j.status === "RUNNING" ? "current" : j.status === "FAILED" ? "failed" : "pending",
                detail: j.error ? `오류 ${j.error.code}${j.error.retryable ? " · 재시도 가능" : ""}` : j.status === "RUNNING" ? `진행률 ${Math.round(j.progress * 100)}%` : undefined,
                at: formatTime(j.createdAt),
              }))}
            />
          </section>
        </div>
      </div>
    </div>
  );
}
