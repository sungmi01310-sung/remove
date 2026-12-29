import { Injectable } from '@nestjs/common';
import type { ExerciseDetailView, ExerciseSummaryView, ExerciseVersionView, Paginated } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { CreateExerciseDto, ListExercisesQuery, UpdateExerciseDto } from './dto/exercise.dto.js';

type Tx = Prisma.TransactionClient;

const VERSION_SELECT = {
  id: true,
  exerciseId: true,
  version: true,
  versionStatus: true,
  name: true,
  description: true,
  instructions: true,
  precautions: true,
  mediaReference: true,
  category: true,
  analysisType: true,
  isDemo: true,
  publishedAt: true,
  createdAt: true,
} satisfies Prisma.ExerciseTemplateSelect;

type VersionRow = Prisma.ExerciseTemplateGetPayload<{ select: typeof VERSION_SELECT }>;

export function toVersionView(v: VersionRow): ExerciseVersionView {
  return {
    id: v.id,
    exerciseId: v.exerciseId,
    version: v.version,
    status: v.versionStatus,
    title: v.name,
    description: v.description,
    instructions: v.instructions,
    precautions: v.precautions,
    mediaReference: v.mediaReference,
    category: v.category,
    analysisType: v.analysisType,
    isDemo: v.isDemo,
    publishedAt: v.publishedAt?.toISOString() ?? null,
    createdAt: v.createdAt.toISOString(),
  };
}

export interface AssignableVersion {
  id: string;
  exerciseId: string;
  name: string;
  analysisConfig: Prisma.JsonValue;
}

/**
 * 운동 라이브러리. 조회 범위는 현재 기관(서버 검증 컨텍스트)으로 제한한다(공유 카탈로그는 이번 범위 밖).
 * - 등록·수정·발행·보관: THERAPIST(컨트롤러 @Roles). ADMIN에게 임상 운동 지침 발행 권한을 자동 부여하지 않는다.
 * - 버전: 수정은 항상 DRAFT 버전에서 이뤄지고, 발행(PUBLISHED)된 버전은 변경 불가(서비스 + DB 트리거).
 *   발행 버전이 있는 운동을 수정하면 최신 발행본을 복사한 새 DRAFT(version+1)를 만든다.
 * - 보관(ARCHIVED): 신규 배정만 막고 기존 계획·수행 기록이 참조하는 버전은 그대로 보존(삭제 API 없음).
 */
@Injectable()
export class ExercisesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  async list(ctx: AuthContext, q: ListExercisesQuery): Promise<Paginated<ExerciseSummaryView>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const where: Prisma.ExerciseWhereInput = {
      organizationId: ctx.organizationId,
      ...(q.status ? { status: q.status } : { status: { not: 'ARCHIVED' } }),
      ...(q.category ? { category: q.category } : {}),
      ...(q.bodyRegion ? { bodyRegion: q.bodyRegion } : {}),
      ...(q.equipment ? { equipment: { contains: q.equipment, mode: 'insensitive' } } : {}),
      ...(q.keyword
        ? { OR: [{ title: { contains: q.keyword, mode: 'insensitive' } }, { code: { contains: q.keyword.toUpperCase() } }] }
        : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.exercise.count({ where }),
      this.prisma.exercise.findMany({
        where,
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          code: true,
          title: true,
          category: true,
          bodyRegion: true,
          equipment: true,
          status: true,
          latestPublishedVersion: true,
          updatedAt: true,
          versions: { where: { OR: [{ versionStatus: 'DRAFT' }, { versionStatus: 'PUBLISHED' }] }, select: { id: true, version: true, versionStatus: true } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => this.summary(r)),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  private summary(r: {
    id: string;
    code: string;
    title: string;
    category: ExerciseSummaryView['category'];
    bodyRegion: ExerciseSummaryView['bodyRegion'];
    equipment: string | null;
    status: ExerciseSummaryView['status'];
    latestPublishedVersion: number | null;
    updatedAt: Date;
    versions: Array<{ id: string; version: number; versionStatus: 'DRAFT' | 'PUBLISHED' }>;
  }): ExerciseSummaryView {
    const latest = r.versions.find((v) => v.versionStatus === 'PUBLISHED' && v.version === r.latestPublishedVersion);
    return {
      id: r.id,
      code: r.code,
      title: r.title,
      category: r.category,
      bodyRegion: r.bodyRegion,
      equipment: r.equipment,
      status: r.status,
      latestPublishedVersion: r.latestPublishedVersion,
      latestPublishedVersionId: latest?.id ?? null,
      hasDraft: r.versions.some((v) => v.versionStatus === 'DRAFT'),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async detail(ctx: AuthContext, exerciseId: string): Promise<ExerciseDetailView> {
    const r = await this.prisma.exercise.findFirst({
      where: { id: exerciseId, organizationId: ctx.organizationId },
      select: {
        id: true,
        code: true,
        title: true,
        category: true,
        bodyRegion: true,
        equipment: true,
        status: true,
        latestPublishedVersion: true,
        updatedAt: true,
        versions: { orderBy: { version: 'desc' }, select: VERSION_SELECT },
      },
    });
    if (!r) throw AuthErrors.notFound();
    const current = r.versions.find((v) => v.versionStatus === 'PUBLISHED' && v.version === r.latestPublishedVersion) ?? null;
    const draft = r.versions.find((v) => v.versionStatus === 'DRAFT') ?? null;
    return {
      ...this.summary({ ...r, versions: r.versions.map((v) => ({ id: v.id, version: v.version, versionStatus: v.versionStatus })) }),
      current: current ? toVersionView(current) : null,
      draft: draft ? toVersionView(draft) : null,
    };
  }

  async versions(ctx: AuthContext, exerciseId: string): Promise<ExerciseVersionView[]> {
    const head = await this.prisma.exercise.findFirst({ where: { id: exerciseId, organizationId: ctx.organizationId }, select: { id: true } });
    if (!head) throw AuthErrors.notFound();
    const rows = await this.prisma.exerciseTemplate.findMany({ where: { exerciseId, organizationId: ctx.organizationId }, orderBy: { version: 'desc' }, select: VERSION_SELECT });
    return rows.map(toVersionView);
  }

  async create(ctx: AuthContext, dto: CreateExerciseDto, requestId?: string): Promise<ExerciseDetailView> {
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const head = await tx.exercise.create({
          data: {
            organizationId: ctx.organizationId,
            code: dto.code,
            title: dto.title,
            category: dto.category,
            bodyRegion: dto.bodyRegion,
            equipment: dto.equipment ?? null,
            status: 'DRAFT',
            createdByTherapistId: ctx.therapistId,
          },
        });
        await tx.exerciseTemplate.create({
          data: {
            organizationId: ctx.organizationId,
            exerciseId: head.id,
            createdByUserId: ctx.userId,
            exerciseCode: dto.code,
            version: 1,
            name: dto.title,
            description: dto.description ?? null,
            instructions: dto.instructions ?? null,
            precautions: dto.precautions ?? null,
            category: dto.category,
            analysisType: dto.analysisType ?? 'REPETITION_COUNT',
            requiredLandmarks: [],
            analysisConfig: {},
            versionStatus: 'DRAFT',
          },
        });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_CREATED', resourceType: 'Exercise', resourceId: head.id, metadata: { version: 1 } });
        return head.id;
      });
      return this.detail(ctx, id);
    } catch (e) {
      if (isUniqueViolation(e)) throw DomainErrors.validation('code', 'taken', '이미 사용 중인 운동 코드입니다.');
      throw e;
    }
  }

  /** 분류 필드는 헤드에, 내용 필드는 DRAFT 버전에 반영한다(DRAFT가 없으면 최신 발행본을 복사해 새 버전 생성). */
  async update(ctx: AuthContext, exerciseId: string, dto: UpdateExerciseDto, requestId?: string): Promise<ExerciseDetailView> {
    await this.prisma.$transaction(async (tx) => {
      const head = await this.lockHead(tx, ctx, exerciseId);
      if (head.status === 'ARCHIVED') throw DomainErrors.invalidState('보관된 운동은 수정할 수 없습니다.');
      const draft = await this.ensureDraft(tx, ctx, head);
      const content: Prisma.ExerciseTemplateUpdateInput = {};
      if (dto.title !== undefined) content.name = dto.title;
      if (dto.description !== undefined) content.description = dto.description;
      if (dto.instructions !== undefined) content.instructions = dto.instructions;
      if (dto.precautions !== undefined) content.precautions = dto.precautions;
      if (dto.analysisType !== undefined) content.analysisType = dto.analysisType;
      if (dto.category !== undefined) content.category = dto.category;
      if (Object.keys(content).length) await tx.exerciseTemplate.update({ where: { id: draft.id }, data: content });
      const headData: Prisma.ExerciseUpdateInput = {};
      if (dto.category !== undefined) headData.category = dto.category;
      if (dto.bodyRegion !== undefined) headData.bodyRegion = dto.bodyRegion;
      if (dto.equipment !== undefined) headData.equipment = dto.equipment;
      // 발행 전 운동은 검색 제목도 DRAFT 이름을 따른다
      if (dto.title !== undefined && head.latestPublishedVersion === null) headData.title = dto.title;
      await tx.exercise.update({ where: { id: head.id }, data: { ...headData, updatedAt: this.clock.now() } });
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'EXERCISE_UPDATED',
        resourceType: 'Exercise',
        resourceId: head.id,
        metadata: { draftVersion: draft.version, fields: Object.keys({ ...content, ...headData }).join(',') },
      });
    });
    return this.detail(ctx, exerciseId);
  }

  async publish(ctx: AuthContext, exerciseId: string, requestId?: string): Promise<ExerciseDetailView> {
    await this.prisma.$transaction(async (tx) => {
      const head = await this.lockHead(tx, ctx, exerciseId);
      if (head.status === 'ARCHIVED') throw DomainErrors.invalidState('보관된 운동은 발행할 수 없습니다.');
      const draft = await tx.exerciseTemplate.findFirst({ where: { exerciseId, versionStatus: 'DRAFT' }, select: { id: true, version: true, name: true, category: true } });
      if (!draft) throw DomainErrors.invalidState('발행할 수정본(DRAFT)이 없습니다.');
      const now = this.clock.now();
      await tx.exerciseTemplate.update({ where: { id: draft.id }, data: { versionStatus: 'PUBLISHED', publishedAt: now, publishedByTherapistId: ctx.therapistId } });
      await tx.exercise.update({ where: { id: head.id }, data: { status: 'PUBLISHED', latestPublishedVersion: draft.version, title: draft.name, category: draft.category } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_PUBLISHED', resourceType: 'Exercise', resourceId: head.id, metadata: { version: draft.version } });
    });
    return this.detail(ctx, exerciseId);
  }

  async archive(ctx: AuthContext, exerciseId: string, requestId?: string): Promise<ExerciseDetailView> {
    await this.prisma.$transaction(async (tx) => {
      const head = await this.lockHead(tx, ctx, exerciseId);
      if (head.status === 'ARCHIVED') return;
      await tx.exercise.update({ where: { id: head.id }, data: { status: 'ARCHIVED', archivedAt: this.clock.now() } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_ARCHIVED', resourceType: 'Exercise', resourceId: head.id });
    });
    return this.detail(ctx, exerciseId);
  }

  /**
   * 계획·템플릿에 배정할 수 있는 운동 버전인지 검증(같은 기관, PUBLISHED 버전, 운동이 보관되지 않음).
   * 트랜잭션 안에서 호출해 검증과 저장 사이의 보관 처리 경쟁을 줄인다(헤드 FOR SHARE).
   */
  async assertAssignable(tx: Tx, organizationId: string, versionIds: string[]): Promise<Map<string, AssignableVersion>> {
    const unique = [...new Set(versionIds)];
    if (unique.length === 0) return new Map();
    const rows = await tx.exerciseTemplate.findMany({
      where: { id: { in: unique }, organizationId },
      select: { id: true, exerciseId: true, name: true, analysisConfig: true, versionStatus: true, exercise: { select: { status: true } } },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const invalid = unique.filter((id) => {
      const r = byId.get(id);
      return !r || r.versionStatus !== 'PUBLISHED' || r.exercise.status === 'ARCHIVED';
    });
    if (invalid.length) throw DomainErrors.exerciseNotAvailable(invalid.map((id) => ({ field: 'exerciseVersionId', reason: id.slice(0, 36) })));
    const heads = [...new Set(rows.map((r) => r.exerciseId))];
    await tx.$queryRaw`SELECT id FROM exercises WHERE id = ANY(${heads}::uuid[]) FOR SHARE`;
    return new Map(rows.map((r) => [r.id, { id: r.id, exerciseId: r.exerciseId, name: r.name, analysisConfig: r.analysisConfig }]));
  }

  private async lockHead(tx: Tx, ctx: AuthContext, exerciseId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM exercises WHERE id = ${exerciseId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
    if (!rows[0]) throw AuthErrors.notFound();
    return tx.exercise.findUniqueOrThrow({ where: { id: exerciseId }, select: { id: true, code: true, status: true, category: true, latestPublishedVersion: true } });
  }

  private async ensureDraft(tx: Tx, ctx: AuthContext, head: { id: string; code: string; category: ExerciseSummaryView['category'] }) {
    const draft = await tx.exerciseTemplate.findFirst({ where: { exerciseId: head.id, versionStatus: 'DRAFT' }, select: { id: true, version: true } });
    if (draft) return draft;
    const latest = await tx.exerciseTemplate.findFirst({ where: { exerciseId: head.id }, orderBy: { version: 'desc' } });
    if (!latest) throw AuthErrors.notFound();
    return tx.exerciseTemplate.create({
      data: {
        organizationId: ctx.organizationId,
        exerciseId: head.id,
        createdByUserId: ctx.userId,
        exerciseCode: head.code,
        version: latest.version + 1,
        name: latest.name,
        description: latest.description,
        instructions: latest.instructions,
        precautions: latest.precautions,
        mediaReference: latest.mediaReference,
        category: latest.category,
        analysisType: latest.analysisType,
        requiredLandmarks: latest.requiredLandmarks,
        analysisConfig: latest.analysisConfig as Prisma.InputJsonValue,
        isDemo: latest.isDemo,
        versionStatus: 'DRAFT',
      },
      select: { id: true, version: true },
    });
  }
}
