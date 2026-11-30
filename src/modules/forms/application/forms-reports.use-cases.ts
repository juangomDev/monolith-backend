import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type { FormsRepositoryPort } from '../domain/form.entity.js';
import { buildFormAnalyticalReport } from '../domain/reports/narrative.builder.js';
import { buildFormsOverviewReport } from '../domain/reports/overview.aggregator.js';
import { parseReportPeriod } from '../domain/reports/period.calculator.js';
import type {
  FormAnalyticalReportResponse,
  FormsReportsOverviewResponse,
} from '../domain/reports/report.types.js';

export interface FormsReportsUseCasesDeps {
  formsRepo: FormsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
}

export class FormsReportsUseCases {
  constructor(private readonly deps: FormsReportsUseCasesDeps) {}

  private assertCanViewReports(principal: Principal): void {
    if (principal.kind === 'USER' && principal.role === 'COLLABORATOR') {
      throw AppError.forbidden(
        'Los reportes analíticos están restringidos a administradores y gestores.',
        'FORBIDDEN'
      );
    }
  }

  public async getOverview(
    options: { periodType?: string; period?: string },
    principal: Principal
  ): Promise<FormsReportsOverviewResponse> {
    this.assertCanViewReports(principal);

    const parsedPeriod = parseReportPeriod(options.periodType, options.period);
    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    const forms = await this.deps.formsRepo.listAllVisibleFormsForReports(scope);
    const entries = await this.deps.formsRepo.listAllEntriesForForms(forms.map((f) => f.id));

    return buildFormsOverviewReport(forms, entries, parsedPeriod);
  }

  public async getFormReport(
    idOrSlug: string,
    options: { periodType?: string; period?: string },
    principal: Principal
  ): Promise<FormAnalyticalReportResponse> {
    this.assertCanViewReports(principal);

    const parsedPeriod = parseReportPeriod(options.periodType, options.period);
    let form = await this.deps.formsRepo.findFormBySlug(idOrSlug);
    if (!form && isValidUuid(idOrSlug)) {
      form = await this.deps.formsRepo.findFormById(idOrSlug);
    }
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(form.folderId);
    if (!FolderAccessPolicy.canReadResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos para ver el reporte de este formulario.', 'FORBIDDEN');
    }

    const entries = await this.deps.formsRepo.listAllEntriesForForm(form.id);
    return buildFormAnalyticalReport(form, entries, parsedPeriod);
  }
}
