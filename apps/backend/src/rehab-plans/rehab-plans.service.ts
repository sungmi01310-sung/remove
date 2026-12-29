import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuditAction, IsoWeekday, RehabPlanAction, RehabPlanDetailView, RehabPlanSummaryView, RehabPlanVersionView, RehabPlanSnapshot } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { addDays, type DateOnly, dateInTimeZone, daysBetween, fromDbDate, isDateOnly, toDbDate } from '../common/time/dates.js';
import { PrismaService } from '../database/prisma.service.js';
import { ExercisesService } from '../exercises/exercises.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { type PlanStatus, RehabPlanStatePolicy, VERSIONED_PLAN_STATUSES } from './domain/rehab-plan-state.policy.js';
import { type ItemInput, normalizePlanExerciseInputs } from './domain/plan-inputs.js';
import { scheduleDates } from './domain/schedule-generator.js';
import type {
  CreatePlanFromTemplateDto,
  CreateRehabPlanDto,
  PlanExerciseInputDto,
  PlanTargetFields,
  PlanTransitionDto,
  UpdateRehabPlanDto,
} from './dto/rehab-plan.dto.js';
import { MAX_PLAN_EXERCISES } from './dto/rehab-plan.dto.js';
import { RehabPlanVersionService } from './rehab-plan-version.service.js';
import { ScheduleSyncService } from './schedule-sync.service.js';

type Tx = Prisma.TransactionClient;
const MAX_PLAN_DAYS = 366;

type LockedPlan = {
  id: string;
  organizationId: string;
  patientId: string;
  therapistId: string;
  status: PlanStatus;
  version: number;
  revision: number;
  title: string;
  startDate: Date | null;
  endDate: Date | null;
};


const AUDIT_BY_ACTION: Record<RehabPlanAction, AuditAction> = {
  activate: 'REHAB_PLAN_ACTIVATED',
  pause: 'REHAB_PLAN_PAUSED',
  resume: 'REHAB_PLAN_RESUMED',
  complete: 'REHAB_PLAN_COMPLETED',
  cancel: 'REHAB_PLAN_CANCELLED',
};

/**
 * 재활 프로그램 서비스.
 * - 작성·수정·상태 전환: 담당 치료사만(트랜잭션 안에서 PatientAccessPolicy.lockForWrite로 담당 관계를 다시 잠금 검증)
 * - 상태 전환은 반드시 RehabPlanStatePolicy를 거치고, DB 트리거가 한 번 더 강제한다.
 * - 동시성: 계획 행 FOR UPDATE + revision 조건부 갱신(updateMany where revision=요청값) → 불일치 409.
 * - 활성화·변경·일정 생성·감사 로그는 하나의 트랜잭션(일부 일정만 저장되는 상태 없음).
 * - 프로그램 수치는 치료사 입력값이며 서비스가 의학적 적정값을 판단·추천하지 않는다.
 */
@Injectable()
export class RehabPlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly exercises: ExercisesService,
    private readonly versions: RehabPlanVersionService,
    private readonly schedules: ScheduleSyncService,
  ) {}

  // ── 조회 ──────────────────────────────────────────────────────────────────

  async listForPatient(ctx: AuthContext, patientId: string, requestId?: string): Promise<RehabPlanSummaryView[]> {
    await this.policy.resolve(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.rehabPlan.findMany({
      where: { organizationId: ctx.organizationId, patientId },
      orderBy: [{ createdAt: 'desc' }],
      take: 50,
      select: this.summarySelect,
    });
    return rows.map((r) => this.toSummary(r));
  }

  /** 환자 본인: DRAFT(작성 중) 계획은 보이지 않는다. 치료사가 지정한 내용은 조회만 가능. */
  async listMine(ctx: AuthContext): Promise<RehabPlanDetailView[]> {
    if (!ctx.patientId) throw AuthErrors.notFound();
    const ids = await this.prisma.rehabPlan.findMany({
      where: { organizationId: ctx.organizationId, patientId: ctx.patientId, status: { notIn: ['DRAFT', 'SUPERSEDED'] } },
      orderBy: [{ activatedAt: 'desc' }],
      take: 20,
      select: { id: true },
    });
    return Promise.all(ids.map((p) => this.buildDetail(ctx, p.id, false)));
  }

  async detail(ctx: AuthContext, planId: string, requestId?: string): Promise<RehabPlanDetailView> {
    const plan = await this.prisma.rehabPlan.findFirst({ where: { id: planId, organizationId: ctx.organizationId }, select: { id: true, patientId: true, status: true } });
    if (!plan) throw AuthErrors.notFound();
    const isPatient = ctx.role === 'PATIENT';
    const allowed = await this.policy.can(ctx, plan.patientId, isPatient ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL');
    if (!allowed || (isPatient && plan.status === 'DRAFT')) {
      await this.policy.deny(ctx, planId, 'VIEW_REHAB_PLAN', requestId, 'RehabPlan');
      throw AuthErrors.notFound();
    }
    return this.buildDetail(ctx, planId, !isPatient);
  }

  async listVersions(ctx: AuthContext, planId: string, requestId?: string): Promise<RehabPlanVersionView[]> {
    const plan = await this.prisma.rehabPlan.findFirst({ where: { id: planId, organizationId: ctx.organizationId }, select: { patientId: true } });
    if (!plan || !(await this.policy.can(ctx, plan.patientId, 'VIEW_CLINICAL'))) {
      await this.policy.deny(ctx, planId, 'VIEW_REHAB_PLAN_VERSIONS', requestId, 'RehabPlan');
      throw AuthErrors.notFound();
    }
    const rows = await this.prisma.rehabPlanVersion.findMany({ where: { rehabPlanId: planId }, orderBy: { version: 'desc' } });
    return rows.map((v) => {
      const snapshot = v.snapshot as unknown as RehabPlanSnapshot;
      return { id: v.id, version: v.version, changeReason: v.changeReason, createdAt: v.createdAt.toISOString(), exerciseCount: snapshot.exercises.length, snapshot };
    });
  }

  // ── 생성 ──────────────────────────────────────────────────────────────────

  async create(ctx: AuthContext, patientId: string, dto: CreateRehabPlanDto, requestId?: string): Promise<RehabPlanDetailView> {
    this.assertDates(dto.startDate ?? null, dto.endDate ?? null);
    const inputs = this.normalizeInputs(dto.exercises ?? []);
    const planId = await this.guardWrite(ctx, patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_CLINICAL', { requireOpen: true });
        const plan = await tx.rehabPlan.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            therapistId: ctx.therapistId!,
            title: dto.title,
            description: dto.description ?? null,
            startDate: dto.startDate ? toDbDate(dto.startDate) : null,
            endDate: dto.endDate ? toDbDate(dto.endDate) : null,
            status: 'DRAFT',
          },
          select: { id: true },
        });
        await this.replaceItems(tx, ctx, plan.id, inputs, false);
        if (dto.goalIds?.length) await this.linkGoals(tx, ctx, patientId, plan.id, dto.goalIds);
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REHAB_PLAN_CREATED', resourceType: 'RehabPlan', resourceId: plan.id, metadata: { exerciseCount: inputs.length, source: 'MANUAL' } });
        return plan.id;
      }),
    );
    return this.buildDetail(ctx, planId, true);
  }

  /** 템플릿은 편의용 초안: 항목을 복사해 DRAFT 계획을 만든다(자동 활성화 없음, 이후 템플릿 변경은 이 계획에 영향 없음). */
  async createFromTemplate(ctx: AuthContext, patientId: string, dto: CreatePlanFromTemplateDto, requestId?: string): Promise<RehabPlanDetailView> {
    const planId = await this.guardWrite(ctx, patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_CLINICAL', { requireOpen: true });
        const template = await tx.rehabPlanTemplate.findFirst({
          where: { id: dto.templateId, organizationId: ctx.organizationId, status: 'ACTIVE' },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        });
        if (!template) throw AuthErrors.notFound();
        const start = dto.startDate ?? null;
        const end = dto.endDate ?? (start && template.defaultDurationDays ? addDays(start, template.defaultDurationDays - 1) : null);
        this.assertDates(start, end);
        const inputs: ItemInput[] = template.items.map((i) => ({
          exerciseVersionId: i.exerciseVersionId,
          targetType: i.targetType,
          targetSets: i.targetSets,
          targetRepetitions: i.targetRepetitions,
          targetDurationSeconds: i.targetDurationSeconds,
          restDurationSeconds: i.restDurationSeconds,
          scheduleDays: i.scheduleDays,
          therapistInstruction: i.therapistInstruction,
        }));
        const plan = await tx.rehabPlan.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            therapistId: ctx.therapistId!,
            title: dto.title ?? template.title,
            description: template.description,
            startDate: start ? toDbDate(start) : null,
            endDate: end ? toDbDate(end) : null,
            status: 'DRAFT',
            sourceTemplateId: template.id,
          },
          select: { id: true },
        });
        await this.replaceItems(tx, ctx, plan.id, inputs, false);
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'REHAB_PLAN_CREATED',
          resourceType: 'RehabPlan',
          resourceId: plan.id,
          metadata: { exerciseCount: inputs.length, source: 'TEMPLATE', templateId: template.id },
        });
        return plan.id;
      }),
    );
    return this.buildDetail(ctx, planId, true);
  }

  // ── 수정 ──────────────────────────────────────────────────────────────────

  async update(ctx: AuthContext, planId: string, dto: UpdateRehabPlanDto, requestId?: string): Promise<RehabPlanDetailView> {
    const inputs = dto.exercises ? this.normalizeInputs(dto.exercises) : null;
    await this.withPlanWrite(ctx, planId, requestId, async (tx, plan) => {
      if (!RehabPlanStatePolicy.isEditable(plan.status)) throw DomainErrors.planTransition(plan.status, 'edit');
      this.assertRevision(plan, dto.revision);
      const versioned = VERSIONED_PLAN_STATUSES.has(plan.status);
      if (versioned && !dto.changeReason) throw DomainErrors.validation('changeReason', 'required', '진행 중인 프로그램을 변경하려면 변경 사유가 필요합니다.');

      const start = dto.startDate !== undefined ? dto.startDate : plan.startDate ? fromDbDate(plan.startDate) : null;
      const end = dto.endDate !== undefined ? dto.endDate : plan.endDate ? fromDbDate(plan.endDate) : null;
      this.assertDates(start, end);
      if (versioned && (!start || !end)) throw DomainErrors.validation('startDate', 'required', '진행 중인 프로그램은 시작일과 종료일이 필요합니다.');
      if (plan.status === 'ACTIVE' && end && end < (await this.today(tx, ctx.organizationId)).today) {
        throw DomainErrors.validation('endDate', 'past', '진행 중인 프로그램의 종료일은 오늘 이후여야 합니다. 종료하려면 프로그램 종료를 사용하세요.');
      }

      const data: Prisma.RehabPlanUpdateManyMutationInput = { revision: { increment: 1 } };
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.startDate !== undefined) data.startDate = dto.startDate ? toDbDate(dto.startDate) : null;
      if (dto.endDate !== undefined) data.endDate = dto.endDate ? toDbDate(dto.endDate) : null;
      if (versioned) data.version = { increment: 1 };
      await this.conditionalUpdate(tx, plan, data);
      if (inputs) await this.replaceItems(tx, ctx, plan.id, inputs, versioned || plan.version > 1);
      if (versioned) {
        if (inputs && inputs.length === 0) throw DomainErrors.planNotReady([{ field: 'exercises', reason: 'empty' }]);
        await this.afterVersionedChange(tx, ctx, plan, dto.changeReason ?? null);
      }
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'REHAB_PLAN_UPDATED',
        resourceType: 'RehabPlan',
        resourceId: plan.id,
        metadata: { status: plan.status, newVersion: versioned ? plan.version + 1 : plan.version, exercisesReplaced: Boolean(inputs) },
      });
    });
    return this.buildDetail(ctx, planId, true);
  }

  /** 항목 단위 변경(추가·수정·제거·순서) — 현재 구성을 읽어 변형한 뒤 update()와 같은 경로로 저장 */
  async mutateItems(
    ctx: AuthContext,
    planId: string,
    revision: number,
    changeReason: string | null | undefined,
    requestId: string | undefined,
    mutate: (items: ItemInput[]) => ItemInput[],
  ): Promise<RehabPlanDetailView> {
    const current = await this.prisma.rehabPlanItem.findMany({
      where: { rehabPlanId: planId, organizationId: ctx.organizationId, removedAt: null },
      orderBy: { sortOrder: 'asc' },
    });
    const items: ItemInput[] = current.map((i) => ({
      itemId: i.id,
      exerciseVersionId: i.exerciseTemplateId,
      targetType: i.targetType,
      targetSets: i.targetSets,
      targetRepetitions: i.targetRepetitions,
      targetDurationSeconds: i.targetDurationSeconds,
      restDurationSeconds: i.restDurationSeconds,
      scheduleDays: i.scheduleDays,
      therapistInstruction: i.therapistInstruction,
    }));
    const next = mutate(items);
    if (next.length > MAX_PLAN_EXERCISES) throw DomainErrors.validation('exercises', 'arrayMaxSize');
    return this.update(ctx, planId, { revision, changeReason: changeReason ?? null, exercises: next as PlanExerciseInputDto[] }, requestId);
  }

  addItem(ctx: AuthContext, planId: string, revision: number, changeReason: string | null | undefined, input: PlanExerciseInputDto, requestId?: string) {
    const [item] = this.normalizeInputs([Object.assign({}, input, { itemId: undefined })]);
    return this.mutateItems(ctx, planId, revision, changeReason, requestId, (items) => {
      const at = input.orderIndex === undefined ? items.length : Math.min(input.orderIndex, items.length);
      return [...items.slice(0, at), item!, ...items.slice(at)];
    });
  }

  updateItem(ctx: AuthContext, planId: string, itemId: string, revision: number, changeReason: string | null | undefined, changes: PlanTargetFields, requestId?: string) {
    return this.mutateItems(ctx, planId, revision, changeReason, requestId, (items) => {
      const idx = items.findIndex((i) => i.itemId === itemId);
      if (idx < 0) throw AuthErrors.notFound();
      const merged = { ...items[idx]!, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) } as ItemInput;
      const [normalized] = this.normalizeInputs([merged as unknown as PlanExerciseInputDto]);
      return items.map((i, n) => (n === idx ? { ...normalized!, itemId } : i));
    });
  }

  removeItem(ctx: AuthContext, planId: string, itemId: string, revision: number, changeReason: string | null | undefined, requestId?: string) {
    return this.mutateItems(ctx, planId, revision, changeReason, requestId, (items) => {
      if (!items.some((i) => i.itemId === itemId)) throw AuthErrors.notFound();
      return items.filter((i) => i.itemId !== itemId);
    });
  }

  reorder(ctx: AuthContext, planId: string, itemIds: string[], revision: number, changeReason: string | null | undefined, requestId?: string) {
    return this.mutateItems(ctx, planId, revision, changeReason, requestId, (items) => {
      const byId = new Map(items.map((i) => [i.itemId!, i]));
      if (itemIds.length !== items.length || itemIds.some((id) => !byId.has(id))) throw DomainErrors.validation('itemIds', 'mismatch', '현재 프로그램의 모든 운동 항목을 한 번씩 지정해야 합니다.');
      return itemIds.map((id) => byId.get(id)!);
    });
  }

  // ── 상태 전환 ─────────────────────────────────────────────────────────────

  async transition(ctx: AuthContext, planId: string, action: RehabPlanAction, dto: PlanTransitionDto, requestId?: string): Promise<RehabPlanDetailView> {
    await this.withPlanWrite(
      ctx,
      planId,
      requestId,
      async (tx, plan) => {
        const to = RehabPlanStatePolicy.next(plan.status, action);
        this.assertRevision(plan, dto.revision);
        const { today, timezone } = await this.today(tx, ctx.organizationId);
        const now = this.clock.now();
        const data: Prisma.RehabPlanUpdateManyMutationInput = { status: to, revision: { increment: 1 } };
        if (action === 'activate') data.activatedAt = now;
        if (action === 'pause') data.pausedAt = now;
        if (action === 'complete') data.completedAt = now;
        if (action === 'cancel') data.cancelledAt = now;

        if (action === 'activate' || action === 'resume') await this.assertReady(tx, plan, today);
        try {
          await this.conditionalUpdate(tx, plan, data);
        } catch (e) {
          if (isUniqueViolation(e, 'rehab_plans_one_active_per_patient_key')) {
            throw new AppException('REHAB_PLAN_INVALID_TRANSITION', '이 환자에게는 이미 진행 중인 프로그램이 있습니다. 기존 프로그램을 일시 중지·종료한 뒤 활성화하세요.', HttpStatus.CONFLICT, [
              { field: 'status', reason: 'activePlanExists' },
            ]);
          }
          throw e;
        }

        let versionId: string | null;
        if (action === 'activate') {
          versionId = (await this.versions.createVersion(tx, { organizationId: ctx.organizationId, planId: plan.id, version: plan.version, changeReason: dto.reason ?? '최초 활성화', membershipId: ctx.membershipId })).id;
        } else {
          // 한 번도 활성화되지 않은 DRAFT 취소: 버전·일정이 없다
          versionId = (await this.versions.latest(tx, plan.id, plan.version))?.id ?? null;
          if (!versionId && plan.status !== 'DRAFT') throw DomainErrors.invalidState('프로그램 버전 정보를 찾을 수 없습니다.');
        }
        const active = to === 'ACTIVE';
        const items = await tx.rehabPlanItem.findMany({ where: { rehabPlanId: plan.id, removedAt: null }, select: { scheduleDays: true } });
        const fresh = await tx.rehabPlan.findUniqueOrThrow({ where: { id: plan.id }, select: { startDate: true, endDate: true } });
        const result = versionId ? await this.schedules.sync(tx, {
          organizationId: ctx.organizationId,
          patientId: plan.patientId,
          planId: plan.id,
          versionId,
          window: active ? { startDate: fromDbDate(fresh.startDate!), endDate: fromDbDate(fresh.endDate!), items } : null,
          today,
          timezone,
          now,
          reason: action === 'pause' ? 'PLAN_PAUSED' : action === 'complete' ? 'PLAN_COMPLETED' : action === 'cancel' ? 'PLAN_CANCELLED' : 'PLAN_CHANGED',
        }) : { created: 0, updated: 0, cancelled: 0 };
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: AUDIT_BY_ACTION[action],
          resourceType: 'RehabPlan',
          resourceId: plan.id,
          metadata: { from: plan.status, to, version: plan.version, schedulesCreated: result.created, schedulesCancelled: result.cancelled },
        });
      },
      { requireActivePatient: action === 'activate' || action === 'resume' },
    );
    return this.buildDetail(ctx, planId, true);
  }

  // ── 내부 ──────────────────────────────────────────────────────────────────

  private async withPlanWrite(
    ctx: AuthContext,
    planId: string,
    requestId: string | undefined,
    fn: (tx: Tx, plan: LockedPlan) => Promise<void>,
    opts: { requireActivePatient?: boolean } = {},
  ): Promise<void> {
    const ref = await this.prisma.rehabPlan.findFirst({ where: { id: planId, organizationId: ctx.organizationId }, select: { patientId: true } });
    if (!ref) throw AuthErrors.notFound();
    await this.guardWrite(ctx, ref.patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, ref.patientId, 'WRITE_CLINICAL', opts.requireActivePatient ? { requireActive: true } : { requireOpen: false });
        const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM rehab_plans WHERE id = ${planId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
        if (!rows[0]) throw AuthErrors.notFound();
        const plan = await tx.rehabPlan.findUniqueOrThrow({
          where: { id: planId },
          select: { id: true, organizationId: true, patientId: true, therapistId: true, status: true, version: true, revision: true, title: true, startDate: true, endDate: true },
        });
        await fn(tx, plan as LockedPlan);
      }),
    );
  }

  /** 정책 거부(404)를 감사 로그로 남기고 다시 던진다(트랜잭션 롤백 이후 기록). */
  private async guardWrite<T>(ctx: AuthContext, patientId: string, requestId: string | undefined, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AppException && e.code === 'RESOURCE_NOT_FOUND') await this.policy.deny(ctx, patientId, 'WRITE_REHAB_PLAN', requestId);
      throw e;
    }
  }

  private assertRevision(plan: LockedPlan, revision: number) {
    if (plan.revision !== revision) throw DomainErrors.planVersionConflict();
  }

  /** 행 잠금 이후에도 조건부 갱신으로 한 번 더 확인(revision 불일치 → 409) */
  private async conditionalUpdate(tx: Tx, plan: LockedPlan, data: Prisma.RehabPlanUpdateManyMutationInput) {
    const r = await tx.rehabPlan.updateMany({ where: { id: plan.id, revision: plan.revision }, data });
    if (r.count !== 1) throw DomainErrors.planVersionConflict();
  }

  private async afterVersionedChange(tx: Tx, ctx: AuthContext, plan: LockedPlan, changeReason: string | null) {
    const version = plan.version + 1;
    const created = await this.versions.createVersion(tx, { organizationId: ctx.organizationId, planId: plan.id, version, changeReason, membershipId: ctx.membershipId });
    if (plan.status !== 'ACTIVE') return; // PAUSED: 재개 시 최신 버전으로 일정 생성
    const { today, timezone } = await this.today(tx, ctx.organizationId);
    const fresh = await tx.rehabPlan.findUniqueOrThrow({ where: { id: plan.id }, select: { startDate: true, endDate: true, items: { where: { removedAt: null }, select: { scheduleDays: true } } } });
    await this.schedules.sync(tx, {
      organizationId: ctx.organizationId,
      patientId: plan.patientId,
      planId: plan.id,
      versionId: created.id,
      window: { startDate: fromDbDate(fresh.startDate!), endDate: fromDbDate(fresh.endDate!), items: fresh.items },
      today,
      timezone,
      now: this.clock.now(),
      reason: 'PLAN_CHANGED',
    });
  }

  /** 활성화·재개 조건: 기간, 운동 항목, 유효한 운동 버전, 생성될 일정 존재 */
  private async assertReady(tx: Tx, plan: LockedPlan, today: DateOnly) {
    const problems: Array<{ field: string; reason: string }> = [];
    const start = plan.startDate ? fromDbDate(plan.startDate) : null;
    const end = plan.endDate ? fromDbDate(plan.endDate) : null;
    if (!start) problems.push({ field: 'startDate', reason: 'required' });
    if (!end) problems.push({ field: 'endDate', reason: 'required' });
    if (start && end && end < start) problems.push({ field: 'endDate', reason: 'beforeStart' });
    if (end && end < today) problems.push({ field: 'endDate', reason: 'past' });
    const items = await tx.rehabPlanItem.findMany({
      where: { rehabPlanId: plan.id, removedAt: null },
      select: { scheduleDays: true, exerciseTemplate: { select: { id: true, versionStatus: true, exercise: { select: { status: true } } } } },
    });
    if (items.length === 0) problems.push({ field: 'exercises', reason: 'empty' });
    for (const i of items) {
      if (i.exerciseTemplate.versionStatus !== 'PUBLISHED' || i.exerciseTemplate.exercise.status === 'ARCHIVED') {
        problems.push({ field: 'exerciseVersionId', reason: `unavailable:${i.exerciseTemplate.id}` });
      }
    }
    if (start && end && end >= start && items.length > 0 && scheduleDates(start, end, items, today).length === 0) {
      problems.push({ field: 'scheduleDays', reason: 'noScheduleInPeriod' });
    }
    if (problems.length) throw DomainErrors.planNotReady(problems);
  }

  private assertDates(start: string | null, end: string | null) {
    for (const [field, v] of [['startDate', start], ['endDate', end]] as const) {
      if (v !== null && !isDateOnly(v)) throw DomainErrors.validation(field, 'isDateOnly');
    }
    if (start && end) {
      if (end < start) throw DomainErrors.validation('endDate', 'beforeStart', '종료일은 시작일 이후여야 합니다.');
      if (daysBetween(start, end) > MAX_PLAN_DAYS) throw DomainErrors.validation('endDate', 'tooLong', `프로그램 기간은 최대 ${MAX_PLAN_DAYS}일입니다.`);
    }
  }

  private normalizeInputs(list: Array<PlanExerciseInputDto | ItemInput>): ItemInput[] {
    return normalizePlanExerciseInputs(list);
  }

  /**
   * 항목 전체 교체. 같은 운동 버전의 기존 항목은 ID를 유지해 갱신(수행 기록 연결 유지)하고,
   * 빠진 항목은 한 번도 활성화되지 않았고 수행 기록이 없으면 삭제, 아니면 removedAt으로 현재 구성에서만 제외한다.
   * 운동 버전을 바꾸면 기존 항목을 제외하고 새 항목을 만든다(수행 기록의 운동 버전은 DB가 변경을 막는다).
   */
  private async replaceItems(tx: Tx, ctx: AuthContext, planId: string, inputs: ItemInput[], everActivated: boolean) {
    const current = await tx.rehabPlanItem.findMany({
      where: { rehabPlanId: planId, removedAt: null },
      select: { id: true, exerciseTemplateId: true, _count: { select: { performances: true } } },
    });
    const currentById = new Map(current.map((c) => [c.id, c]));
    const keep = new Map<string, ItemInput>();
    for (const i of inputs) {
      const c = i.itemId ? currentById.get(i.itemId) : undefined;
      if (i.itemId && !c) throw DomainErrors.validation('itemId', 'notInPlan');
      if (c && c.exerciseTemplateId === i.exerciseVersionId) keep.set(c.id, i);
    }
    const existingVersions = new Set(current.map((c) => c.exerciseTemplateId));
    const newVersions = inputs.filter((i) => !(i.itemId && keep.has(i.itemId))).map((i) => i.exerciseVersionId).filter((v) => !existingVersions.has(v));
    const assignable = await this.exercises.assertAssignable(tx, ctx.organizationId, newVersions);
    const configs = new Map(assignable);
    const missingConfig = inputs.map((i) => i.exerciseVersionId).filter((v) => !configs.has(v));
    if (missingConfig.length) {
      const rows = await tx.exerciseTemplate.findMany({ where: { id: { in: missingConfig }, organizationId: ctx.organizationId }, select: { id: true, exerciseId: true, name: true, analysisConfig: true } });
      for (const r of rows) configs.set(r.id, r);
    }

    // 1) 순서 충돌 방지: 현재 항목 순서를 임시 구간으로 이동(부분 유니크 인덱스는 지연 검사가 안 됨)
    await tx.$executeRaw`UPDATE rehab_plan_items SET sort_order = sort_order + 10000 WHERE rehab_plan_id = ${planId}::uuid AND removed_at IS NULL`;
    const now = this.clock.now();
    // 2) 빠진 항목 제거
    for (const c of current) {
      if (keep.has(c.id)) continue;
      if (!everActivated && c._count.performances === 0) await tx.rehabPlanItem.delete({ where: { id: c.id } });
      else await tx.rehabPlanItem.update({ where: { id: c.id }, data: { removedAt: now } });
    }
    // 3) 유지·생성
    for (const [n, i] of inputs.entries()) {
      const fields = {
        sortOrder: n,
        targetType: i.targetType,
        targetSets: i.targetSets,
        targetRepetitions: i.targetRepetitions,
        targetDurationSeconds: i.targetDurationSeconds,
        restDurationSeconds: i.restDurationSeconds,
        scheduleDays: i.scheduleDays,
        therapistInstruction: i.therapistInstruction,
      };
      if (i.itemId && keep.has(i.itemId)) {
        await tx.rehabPlanItem.update({ where: { id: i.itemId }, data: fields });
      } else {
        const cfg = configs.get(i.exerciseVersionId);
        if (!cfg) throw DomainErrors.exerciseNotAvailable([{ field: 'exerciseVersionId', reason: i.exerciseVersionId.slice(0, 36) }]);
        const snapshot = cfg.analysisConfig && typeof cfg.analysisConfig === 'object' && !Array.isArray(cfg.analysisConfig) ? cfg.analysisConfig : {};
        await tx.rehabPlanItem.create({
          data: { organizationId: ctx.organizationId, rehabPlanId: planId, exerciseTemplateId: i.exerciseVersionId, analysisConfigSnapshot: snapshot as Prisma.InputJsonValue, ...fields },
        });
      }
    }
  }

  private async linkGoals(tx: Tx, ctx: AuthContext, patientId: string, planId: string, goalIds: string[]) {
    const r = await tx.rehabGoal.updateMany({ where: { id: { in: goalIds }, organizationId: ctx.organizationId, patientId }, data: { rehabPlanId: planId, revision: { increment: 1 } } });
    if (r.count !== new Set(goalIds).size) throw DomainErrors.validation('goalIds', 'notFound');
  }

  async today(tx: Tx | PrismaService, organizationId: string) {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    return { today: dateInTimeZone(this.clock.now(), org.timezone), timezone: org.timezone };
  }

  private readonly summarySelect = {
    id: true,
    patientId: true,
    title: true,
    status: true,
    version: true,
    revision: true,
    startDate: true,
    endDate: true,
    activatedAt: true,
    updatedAt: true,
    therapist: { select: { id: true, displayName: true } },
    _count: { select: { items: { where: { removedAt: null } } } },
  } satisfies Prisma.RehabPlanSelect;

  private toSummary(r: Prisma.RehabPlanGetPayload<{ select: RehabPlansService['summarySelect'] }>): RehabPlanSummaryView {
    return {
      id: r.id,
      patientId: r.patientId,
      title: r.title,
      status: r.status,
      version: r.version,
      revision: r.revision,
      startDate: r.startDate ? fromDbDate(r.startDate) : null,
      endDate: r.endDate ? fromDbDate(r.endDate) : null,
      exerciseCount: r._count.items,
      therapist: r.therapist,
      activatedAt: r.activatedAt?.toISOString() ?? null,
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async buildDetail(ctx: AuthContext, planId: string, includeTransitions: boolean): Promise<RehabPlanDetailView> {
    const p = await this.prisma.rehabPlan.findFirst({
      where: { id: planId, organizationId: ctx.organizationId },
      select: {
        ...this.summarySelect,
        description: true,
        pausedAt: true,
        completedAt: true,
        cancelledAt: true,
        parentPlanId: true,
        sourceTemplateId: true,
        items: {
          where: { removedAt: null },
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            sortOrder: true,
            targetType: true,
            targetSets: true,
            targetRepetitions: true,
            targetDurationSeconds: true,
            restDurationSeconds: true,
            scheduleDays: true,
            therapistInstruction: true,
            exerciseTemplate: { select: { id: true, exerciseId: true, version: true, name: true, category: true, instructions: true, precautions: true } },
          },
        },
      },
    });
    if (!p) throw AuthErrors.notFound();
    const { today } = await this.today(this.prisma, ctx.organizationId);
    const [grouped, upcoming] = await Promise.all([
      this.prisma.exerciseSchedule.groupBy({ by: ['status'], where: { rehabPlanId: planId }, _count: { _all: true } }),
      this.prisma.exerciseSchedule.count({ where: { rehabPlanId: planId, status: 'SCHEDULED', scheduledDate: { gte: toDbDate(today) } } }),
    ]);
    const count = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    return {
      ...this.toSummary(p),
      description: p.description,
      pausedAt: p.pausedAt?.toISOString() ?? null,
      completedAt: p.completedAt?.toISOString() ?? null,
      cancelledAt: p.cancelledAt?.toISOString() ?? null,
      parentPlanId: p.parentPlanId,
      sourceTemplateId: p.sourceTemplateId,
      exercises: p.items.map((i) => ({
        id: i.id,
        orderIndex: i.sortOrder,
        exerciseId: i.exerciseTemplate.exerciseId,
        exerciseVersionId: i.exerciseTemplate.id,
        exerciseVersion: i.exerciseTemplate.version,
        title: i.exerciseTemplate.name,
        category: i.exerciseTemplate.category,
        instructions: i.exerciseTemplate.instructions,
        precautions: i.exerciseTemplate.precautions,
        targetType: i.targetType,
        targetSets: i.targetSets,
        targetRepetitions: i.targetRepetitions,
        targetDurationSeconds: i.targetDurationSeconds,
        restDurationSeconds: i.restDurationSeconds,
        scheduleDays: i.scheduleDays as IsoWeekday[],
        therapistInstruction: i.therapistInstruction,
      })),
      allowedTransitions: includeTransitions ? RehabPlanStatePolicy.allowedActions(p.status as PlanStatus) : [],
      scheduleSummary: {
        total: grouped.reduce((a, g) => a + g._count._all, 0),
        completed: count('COMPLETED'),
        partial: count('PARTIALLY_COMPLETED'),
        skipped: count('SKIPPED'),
        cancelled: count('CANCELLED'),
        upcoming,
      },
    };
  }
}
