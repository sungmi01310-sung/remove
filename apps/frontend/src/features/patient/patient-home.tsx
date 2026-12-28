import { ArrowRight, Footprints, MessageCircle, ScanLine } from "lucide-react";
import Link from "next/link";
import { FigureIllustration } from "@/components/brand/figure-illustration";
import { ButtonLink } from "@/components/ui/button";
import { DemoNotice } from "@/components/ui/demo-notice";
import { ProgressBar } from "@/components/ui/progress-bar";
import { StatusBadge } from "@/components/ui/status-badge";
import { POSTURE_METRIC_LABELS } from "@/mocks/assessments";
import type { ExerciseTemplateRecord, FeedbackItem, MotionSessionDetail, PatientRecord, PostureAssessmentDetail, RehabPlanRecord, ScheduleItem } from "@/types/domain";
import { formatDateTime, formatMetric, formatMonthDay, formatTime } from "@/utils/format";

export interface PatientHomeProps {
  patient: PatientRecord;
  plan: RehabPlanRecord | null;
  templates: ExerciseTemplateRecord[];
  today: ScheduleItem[];
  upcoming: ScheduleItem[];
  feedback: FeedbackItem | null;
  sessions: MotionSessionDetail[];
  posture: PostureAssessmentDetail | null;
  todayLabel: string;
}

/** 환자 홈: 측정값·수행 기록 중심. 건강 상태의 정상/비정상 판정은 표시하지 않는다. */
export function PatientHome({ patient, plan, templates, today, upcoming, feedback, sessions, posture, todayLabel }: PatientHomeProps) {
  const exercises = today.filter((t) => t.kind === "EXERCISE");
  const done = exercises.filter((e) => e.status === "COMPLETED").length;
  const tpl = (id: string) => templates.find((t) => t.id === id);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-[15px] text-ink-2">{todayLabel}</p>
        <h1 className="mt-1 text-page font-bold text-navy">안녕하세요, {patient.displayName}님</h1>
      </div>
      <DemoNotice>시연 환자(가상 환자 01)의 가상 데이터입니다. 실제 계정과 연결되지 않았습니다.</DemoNotice>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          {/* 오늘의 운동 */}
          <section aria-labelledby="today-title" className="rounded-lg border border-line bg-surface p-5 sm:p-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="today-title" className="text-xl font-bold text-navy">오늘 등록된 운동</h2>
                {plan ? <p className="mt-0.5 text-[14px] text-ink-2">{plan.title}</p> : null}
              </div>
              <Link href="/patient/exercises" className="inline-flex min-h-10 items-center gap-1 text-[15px] font-semibold text-primary">전체 계획 <ArrowRight aria-hidden className="size-4" /></Link>
            </div>
            <ProgressBar className="mt-4" value={exercises.length ? done / exercises.length : 0} label={`${exercises.length}개 중 ${done}개 완료`} showValue={false} />
            <ul className="mt-4 flex flex-col divide-y divide-line">
              {plan?.items.map((item, i) => {
                const t = tpl(item.exerciseTemplateId);
                const sched = exercises[i];
                const completed = sched?.status === "COMPLETED";
                return (
                  <li key={item.id} className="flex items-center gap-4 py-4">
                    <div className="size-16 shrink-0 overflow-hidden rounded-md">{t ? <FigureIllustration scene={t.illustration} label={`${t.name} 동작 일러스트`} /> : null}</div>
                    <div className="min-w-0 flex-1">
                      <p className={completed ? "text-[17px] font-semibold text-ink-3 line-through" : "text-[17px] font-semibold text-ink"}>{t?.name}</p>
                      <p className="tabular text-[15px] text-ink-2">
                        {item.targetSets}세트 × {item.targetRepetitions != null ? `${item.targetRepetitions}회` : `${item.targetDurationSeconds}초`}
                        {sched ? ` · ${formatTime(sched.scheduledAt)}` : ""}
                      </p>
                    </div>
                    {completed ? (
                      <span className="text-[15px] font-semibold text-success">✓ 완료</span>
                    ) : t?.analysisType === "REPETITION_COUNT" ? (
                      <ButtonLink href={`/patient/motion/${item.id}`} size="lg" className="min-w-20">시작</ButtonLink>
                    ) : (
                      <ButtonLink href={`/patient/exercises/${item.id}`} size="lg" variant="secondary">안내</ButtonLink>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {/* 빠른 AI 분석 */}
          <section aria-labelledby="quick-title" className="grid gap-3 sm:grid-cols-3">
            <h2 id="quick-title" className="sr-only">빠른 AI 분석 시작</h2>
            {[
              { href: "/patient/assessments/new", icon: ScanLine, t: "AI 자세 측정", d: "정면·측면·후면" },
              { href: "/patient/gait", icon: Footprints, t: "AI 보행 분석", d: "측면 보행 영상" },
              { href: "/patient/assistant", icon: MessageCircle, t: "AI 정보 검색", d: "승인 자료 기반" },
            ].map((q) => (
              <Link key={q.href} href={q.href} className="flex min-h-20 items-center gap-3 rounded-lg border border-line bg-surface px-4 py-4 hover:border-primary">
                <q.icon aria-hidden className="size-6 text-primary" />
                <span>
                  <span className="block text-[16px] font-bold text-navy">{q.t}</span>
                  <span className="block text-[13px] text-ink-2">{q.d}</span>
                </span>
              </Link>
            ))}
          </section>

          {/* 최근 수행 기록 */}
          <section aria-labelledby="recent-title" className="rounded-lg border border-line bg-surface p-5 sm:p-6">
            <div className="flex items-end justify-between gap-3">
              <h2 id="recent-title" className="text-xl font-bold text-navy">최근 수행 기록</h2>
              <Link href="/patient/history" className="inline-flex min-h-10 items-center gap-1 text-[15px] font-semibold text-primary">전체 기록 <ArrowRight aria-hidden className="size-4" /></Link>
            </div>
            <ul className="mt-3 divide-y divide-line">
              {sessions.slice(0, 4).map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                  <span className="tabular w-32 text-[14px] text-ink-2">{s.startedAt ? formatDateTime(s.startedAt).slice(5) : "—"}</span>
                  <span className="min-w-[11rem] flex-1 text-[16px] font-medium text-ink">{s.exerciseName}</span>
                  <span className="tabular text-[15px] text-ink">{s.detectedRepetitions == null ? "횟수 미확정" : `${s.detectedRepetitions}/${s.targetRepetitionsSnapshot}회`}</span>
                  <StatusBadge kind="session" status={s.status} />
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="flex flex-col gap-6">
          <section aria-labelledby="fb-title" className="rounded-lg border-l-4 border-l-navy bg-surface p-5 shadow-sm">
            <h2 id="fb-title" className="text-[17px] font-bold text-navy">치료사 피드백</h2>
            {feedback ? (
              <>
                <p className="mt-2 text-[16px] leading-relaxed text-ink">{feedback.body}</p>
                <p className="tabular mt-2 text-[13px] text-ink-2">{feedback.therapistName} · {formatDateTime(feedback.createdAt)}</p>
              </>
            ) : (
              <p className="mt-2 text-[15px] text-ink-2">아직 피드백이 없습니다.</p>
            )}
          </section>

          <section aria-labelledby="up-title" className="rounded-lg border border-line bg-surface p-5">
            <div className="flex items-end justify-between">
              <h2 id="up-title" className="text-[17px] font-bold text-navy">예정된 일정</h2>
              <Link href="/patient/schedule" className="text-sm font-semibold text-primary">전체</Link>
            </div>
            <ul className="mt-3 flex flex-col gap-3">
              {upcoming.slice(0, 3).map((u) => (
                <li key={u.id} className="flex gap-3">
                  <span className="tabular w-20 shrink-0 text-[14px] font-semibold text-navy">{formatMonthDay(u.scheduledAt)}</span>
                  <span className="text-[15px] text-ink">{u.title}<span className="tabular block text-[13px] text-ink-2">{formatTime(u.scheduledAt)} · {u.durationMin}분</span></span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="posture-title" className="rounded-lg border border-line bg-surface p-5">
            <div className="flex items-end justify-between">
              <h2 id="posture-title" className="text-[17px] font-bold text-navy">최근 자세 측정</h2>
              {posture ? <Link href={`/patient/assessments/${posture.id}`} className="text-sm font-semibold text-primary">자세히</Link> : null}
            </div>
            {posture ? (
              <>
                <p className="tabular mt-1 text-[13px] text-ink-2">정면 · {formatDateTime(posture.capturedAt)}</p>
                <dl className="mt-3 grid grid-cols-2 gap-3">
                  {["SHOULDER_TILT", "PELVIS_TILT"].map((c) => {
                    const m = posture.metrics.find((x) => x.metricCode === c);
                    return (
                      <div key={c}>
                        <dt className="text-[13px] text-ink-2">{POSTURE_METRIC_LABELS[c]}</dt>
                        <dd className="tabular text-2xl font-bold text-navy">{formatMetric(m?.value ?? null, "deg")}</dd>
                      </div>
                    );
                  })}
                </dl>
                <p className="mt-2 text-[12.5px] text-ink-2">수치의 의미는 담당 치료사와 함께 확인하세요.</p>
              </>
            ) : (
              <p className="mt-2 text-[15px] text-ink-2">측정 기록이 없습니다.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
