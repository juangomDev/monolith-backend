import { FolderPermission, Role } from '@prisma/client';
import { prisma } from '../../config/db.js';
import { AppError } from '../../shared/errors.js';
import { buildResourceFolderVisibilityWhere } from '../../shared/folder-visibility.js';
import { foldersSharesService, type FoldersSharesService } from '../folders/folders.shares.service.js';
import { formsRepository, type FormsRepository } from './forms.repository.js';
import type { CallerContext } from './forms.service.js';
import {
  buildFormAnalyticalReport,
  buildFormsOverviewReport,
  parseReportPeriod,
  type FormAnalyticalReportResponse,
  type FormsReportsOverviewResponse,
  type ReportEntryRecord,
  type ReportFormMeta,
} from './forms.reports.analytics.js';

export interface FormReportQueryOptions {
  periodType?: string;
  period?: string;
  now?: Date;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertReportsRole(caller: CallerContext): void {
  if (caller.role === Role.COLLABORATOR) {
    throw new AppError(
      403,
      'Los colaboradores no tienen permiso para consultar los reportes analíticos de formularios',
      'FORBIDDEN'
    );
  }
}

function toReportFormMeta(form: any): ReportFormMeta {
  return {
    id: form.id,
    slug: form.slug,
    title: form.title,
    folderId: form.folderId,
    folderName: form.folder?.name ?? null,
    allowedResolutionStates:
      Array.isArray(form.allowedResolutionStates) && form.allowedResolutionStates.length > 0
        ? form.allowedResolutionStates
        : ['VALID', 'INVALID'],
    entryFieldsSchema: form.entryFieldsSchema,
    resolutionFieldsSchema: form.resolutionFieldsSchema,
  };
}

function normalizeEntryRow(row: any): ReportEntryRecord {
  return {
    id: row.id,
    formId: row.formId,
    status: row.status,
    entryPayload: (row.entryPayload as Record<string, unknown> | null) ?? null,
    resolutionPayload: (row.resolutionPayload as Record<string, unknown> | null) ?? null,
    resolvedById: row.resolvedById ?? null,
    resolvedBy: row.resolvedBy ?? null,
    resolvedAt: row.resolvedAt ? new Date(row.resolvedAt) : null,
    createdAt: new Date(row.createdAt),
  };
}

export class FormsReportsService {
  constructor(
    private readonly repo: Pick<FormsRepository, 'findFormBySlug' | 'findFormById'> = formsRepository,
    private readonly sharesService: Pick<FoldersSharesService, 'assertFolderAccess'> = foldersSharesService
  ) {}

  async getOverview(
    options: FormReportQueryOptions,
    caller: CallerContext
  ): Promise<FormsReportsOverviewResponse> {
    assertReportsRole(caller);
    const period = parseReportPeriod(options);

    const isAdmin = caller.role === Role.ADMIN;
    const visibilityWhere = isAdmin
      ? {}
      : buildResourceFolderVisibilityWhere({
          userId: caller.id,
          isAdmin: false,
          role: caller.role,
          allowUnassigned: false,
        }) || {};

    const rawForms = await prisma.formDefinition.findMany({
      where: visibilityWhere,
      select: {
        id: true,
        slug: true,
        title: true,
        folderId: true,
        allowedResolutionStates: true,
        entryFieldsSchema: true,
        resolutionFieldsSchema: true,
        folder: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const forms = rawForms.map(toReportFormMeta);
    if (forms.length === 0) {
      return buildFormsOverviewReport({
        period,
        forms: [],
        receivedEntries: [],
        resolvedEntries: [],
        openPendingAtAsOfEntries: [],
        prevReceivedByForm: new Map(),
        prevResolvedCount: 0,
      });
    }

    const formIds = forms.map((f) => f.id);

    const [receivedRaw, resolvedRaw, openPendingRaw, prevReceivedGroups, prevResolvedCount] =
      await Promise.all([
        prisma.formEntry.findMany({
          where: {
            formId: { in: formIds },
            createdAt: { gte: period.start, lt: period.end },
          },
          select: {
            id: true,
            formId: true,
            status: true,
            entryPayload: true,
            resolvedAt: true,
            createdAt: true,
          },
        }),
        prisma.formEntry.findMany({
          where: {
            formId: { in: formIds },
            status: { not: 'NEW' },
            resolvedAt: { gte: period.start, lt: period.asOf },
          },
          select: {
            id: true,
            formId: true,
            status: true,
            resolvedById: true,
            resolvedBy: { select: { id: true, username: true } },
            resolvedAt: true,
            createdAt: true,
          },
        }),
        prisma.formEntry.findMany({
          where: {
            formId: { in: formIds },
            createdAt: { lt: period.end },
            OR: [{ status: 'NEW' }, { resolvedAt: null }, { resolvedAt: { gte: period.asOf } }],
          },
          select: {
            id: true,
            formId: true,
            status: true,
            resolvedAt: true,
            createdAt: true,
          },
        }),
        prisma.formEntry.groupBy({
          by: ['formId'],
          where: {
            formId: { in: formIds },
            createdAt: { gte: period.prevStart, lt: period.prevEnd },
          },
          _count: { id: true },
        }),
        prisma.formEntry.count({
          where: {
            formId: { in: formIds },
            status: { not: 'NEW' },
            resolvedAt: { gte: period.prevStart, lt: period.prevEnd },
          },
        }),
      ]);

    const prevReceivedByForm = new Map<string, number>();
    for (const grp of prevReceivedGroups) {
      prevReceivedByForm.set(grp.formId, grp._count.id);
    }

    return buildFormsOverviewReport({
      period,
      forms,
      receivedEntries: receivedRaw.map(normalizeEntryRow),
      resolvedEntries: resolvedRaw.map(normalizeEntryRow),
      openPendingAtAsOfEntries: openPendingRaw.map(normalizeEntryRow),
      prevReceivedByForm,
      prevResolvedCount,
    });
  }

  async getFormReport(
    idOrSlug: string,
    options: FormReportQueryOptions,
    caller: CallerContext
  ): Promise<FormAnalyticalReportResponse> {
    assertReportsRole(caller);
    const period = parseReportPeriod(options);

    const cleanKey = idOrSlug.trim();
    let form = await this.repo.findFormBySlug(cleanKey);
    if (!form && UUID_REGEX.test(cleanKey)) {
      form = await this.repo.findFormById(cleanKey);
    }
    if (!form) {
      throw new AppError(404, 'Formulario no encontrado', 'FORM_NOT_FOUND');
    }

    await this.sharesService.assertFolderAccess(form.folderId, caller, FolderPermission.READ);

    const [
      receivedRaw,
      resolvedRaw,
      openPendingRaw,
      prevResolvedRaw,
      prevReceivedCount,
      totalHistoricalEntries,
    ] = await Promise.all([
      prisma.formEntry.findMany({
        where: {
          formId: form.id,
          createdAt: { gte: period.start, lt: period.end },
        },
        select: {
          id: true,
          formId: true,
          status: true,
          entryPayload: true,
          resolutionPayload: true,
          resolvedById: true,
          resolvedAt: true,
          createdAt: true,
        },
      }),
      prisma.formEntry.findMany({
        where: {
          formId: form.id,
          status: { not: 'NEW' },
          resolvedAt: { gte: period.start, lt: period.asOf },
        },
        select: {
          id: true,
          formId: true,
          status: true,
          entryPayload: true,
          resolutionPayload: true,
          resolvedById: true,
          resolvedBy: { select: { id: true, username: true } },
          resolvedAt: true,
          createdAt: true,
        },
      }),
      prisma.formEntry.findMany({
        where: {
          formId: form.id,
          createdAt: { lt: period.end },
          OR: [{ status: 'NEW' }, { resolvedAt: null }, { resolvedAt: { gte: period.asOf } }],
        },
        select: {
          id: true,
          formId: true,
          status: true,
          entryPayload: true,
          resolvedAt: true,
          createdAt: true,
        },
      }),
      prisma.formEntry.findMany({
        where: {
          formId: form.id,
          status: { not: 'NEW' },
          resolvedAt: { gte: period.prevStart, lt: period.prevEnd },
        },
        select: {
          createdAt: true,
          resolvedAt: true,
        },
      }),
      prisma.formEntry.count({
        where: {
          formId: form.id,
          createdAt: { gte: period.prevStart, lt: period.prevEnd },
        },
      }),
      prisma.formEntry.count({
        where: { formId: form.id },
      }),
    ]);

    return buildFormAnalyticalReport({
      form: toReportFormMeta(form),
      period,
      totalHistoricalEntries,
      receivedEntries: receivedRaw.map(normalizeEntryRow),
      resolvedEntries: resolvedRaw.map(normalizeEntryRow),
      openPendingAtAsOfEntries: openPendingRaw.map(normalizeEntryRow),
      prevReceivedCount,
      prevResolvedEntries: prevResolvedRaw.map((r) => ({
        createdAt: new Date(r.createdAt),
        resolvedAt: r.resolvedAt ? new Date(r.resolvedAt) : null,
      })),
    });
  }
}

export const formsReportsService = new FormsReportsService();
