import { createHash } from 'node:crypto';
import { noteInputCanonical, type NoteSegmentIn, type SpeakerLabel } from '@remove/shared-types';
import { foldRevisions } from '../consultations/consultations.service.js';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'transcript'>;

export interface FinalizedNoteInput {
  transcriptId: string;
  consultationId: string;
  patientId: string;
  transcriptRevision: number;
  segments: NoteSegmentIn[];
  inputHash: string;
}

export type NoteInputResult = { ok: true; value: FinalizedNoteInput } | { ok: false; reason: 'NOT_FOUND' | 'NOT_FINALIZED' | 'EMPTY' };

const LABELS = new Set<SpeakerLabel>(['THERAPIST', 'PATIENT', 'OTHER', 'UNKNOWN']);

export function noteInputHash(segments: NoteSegmentIn[]): string {
  return createHash('sha256').update(noteInputCanonical(segments), 'utf8').digest('hex');
}

/**
 * STEP 15 LLM 입력: 치료사가 확정(FINALIZED)한 전사본의 검토 반영 세그먼트(Raw + Revision)만.
 * - 미검토(REVIEW_REQUIRED·EDITING·REVIEWED)·대체(SUPERSEDED) 전사본은 거부한다.
 * - 최소 정보: 세그먼트 번호·화자 라벨·문장·시간(이름·연락처 등 식별 정보 없음).
 * 작업 생성(API)과 실행 직전(Worker)에서 같은 함수로 만들고 해시를 비교한다.
 */
export async function loadFinalizedNoteInput(db: Db, organizationId: string, transcriptId: string): Promise<NoteInputResult> {
  const t = await db.transcript.findFirst({
    where: { id: transcriptId, organizationId },
    include: { consultation: { select: { patientId: true } }, segments: { orderBy: { segmentIndex: 'asc' } }, revisions: { orderBy: { version: 'asc' } } },
  });
  if (!t) return { ok: false, reason: 'NOT_FOUND' };
  if (t.reviewStatus !== 'FINALIZED' || !t.finalizedAt || !t.finalizedByMembershipId) return { ok: false, reason: 'NOT_FINALIZED' };
  const folded = foldRevisions(t.segments, t.revisions.map((r) => r.changes as unknown as Parameters<typeof foldRevisions>[1][number]));
  const segments: NoteSegmentIn[] = folded.map((s) => ({
    segmentIndex: s.segmentIndex,
    speakerLabel: LABELS.has(s.speakerLabel) ? s.speakerLabel : 'UNKNOWN',
    text: s.text,
    startMs: s.startMs,
    endMs: s.endMs,
  }));
  if (!segments.some((s) => s.text.trim())) return { ok: false, reason: 'EMPTY' };
  return {
    ok: true,
    value: {
      transcriptId: t.id,
      consultationId: t.consultationId,
      patientId: t.consultation.patientId,
      transcriptRevision: t.currentRevision,
      segments,
      inputHash: noteInputHash(segments),
    },
  };
}
