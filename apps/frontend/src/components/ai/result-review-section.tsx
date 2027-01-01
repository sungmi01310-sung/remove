"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";

type Decision = "REVIEWED" | "REJECTED";

interface ReviewedResult {
  publication: string;
  reviewStatus: string;
  reviews: Array<{ id: string; decision: Decision; note: string | null; reviewerName: string | null; createdAt: string }>;
}

const DECISION_LABEL: Record<Decision, string> = { REVIEWED: "검토 완료", REJECTED: "검토 제외" };

/** 분석 결과의 치료사 검토와 환자 공개. 검토를 마친 결과만 공개할 수 있고, 분석 값은 바꾸지 않는다. */
export function ResultReviewSection<D extends ReviewedResult>({ detail, title = "치료사 검토", titleClassName = "font-semibold text-ink", description, placeholder, testIds, onReview, onPublish, onDone }: {
  detail: D;
  title?: string;
  titleClassName?: string;
  description: string;
  placeholder: string;
  testIds: { section: string; approve: string; publish: string };
  onReview: (decision: Decision, note: string) => Promise<D>;
  onPublish: () => Promise<D>;
  onDone: (d: D) => void;
}) {
  const [note, setNote] = useState("");
  const review = useMutation({ mutationFn: (decision: Decision) => onReview(decision, note), onSuccess: (d) => (setNote(""), onDone(d)), onError: () => toast.error("검토를 저장하지 못했습니다.") });
  const publish = useMutation({ mutationFn: onPublish, onSuccess: onDone, onError: () => toast.error("공개하지 못했습니다. 검토 완료 상태인지 확인하세요.") });
  const published = detail.publication === "PUBLISHED";
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line p-4" aria-label="치료사 검토" data-testid={testIds.section}>
      <h3 className={`text-[15px] ${titleClassName}`}>{title}</h3>
      <p className="text-[12.5px] text-ink-3">{description}</p>
      {detail.reviews.length ? (
        <ul className="text-[12.5px] text-ink-2">
          {detail.reviews.map((r) => (
            <li key={r.id}>
              {formatDateTime(r.createdAt)} · {r.reviewerName ?? "치료사"} · {DECISION_LABEL[r.decision]}
              {r.note ? ` — ${r.note}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <Textarea aria-label="검토 메모" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder={placeholder} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => review.mutate("REVIEWED")} disabled={review.isPending} data-testid={testIds.approve}>
          검토 완료
        </Button>
        <Button size="sm" variant="secondary" onClick={() => review.mutate("REJECTED")} disabled={review.isPending}>
          검토 제외
        </Button>
        <Button size="sm" variant="secondary" onClick={() => publish.mutate()} disabled={publish.isPending || published || detail.reviewStatus !== "REVIEWED"} data-testid={testIds.publish}>
          {published ? "공개됨" : "환자에게 공개"}
        </Button>
      </div>
    </section>
  );
}
