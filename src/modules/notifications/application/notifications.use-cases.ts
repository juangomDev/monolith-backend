import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { Principal, UserPrincipal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type { FormsRepositoryPort } from '../../forms/domain/form.entity.js';
import type {
  EnrichedNotification,
  NotificationsRepositoryPort,
  SseBroadcasterPort,
} from '../domain/notification.entity.js';

const FORM_NOTIFICATION_TYPES = new Set([
  'FORM_ENTRY_NEW',
  'FORM_ENTRY_CREATED',
  'FORM_ENTRY_RESOLVED',
]);

export interface NotificationsUseCasesDeps {
  notifRepo: NotificationsRepositoryPort;
  formsRepo: FormsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  sseManager: SseBroadcasterPort;
  idGenerator: IdGeneratorPort;
}

export class NotificationsUseCases {
  constructor(private readonly deps: NotificationsUseCasesDeps) {}

  private assertHumanUser(principal: Principal): UserPrincipal {
    if (!FolderAccessPolicy.canAccessPersonalFeatures(principal) || principal.kind !== 'USER') {
      throw AppError.forbidden(
        'Las notificaciones y suscripciones solo están disponibles para cuentas de usuario.',
        'FORBIDDEN'
      );
    }
    return principal;
  }

  public async listNotifications(
    principal: Principal,
    options: { page?: number; limit?: number; unreadOnly?: boolean }
  ) {
    const user = this.assertHumanUser(principal);
    const page = options.page ?? 1;
    const limit = Math.min(options.limit ?? 20, 100);
    const { items, total } = await this.deps.notifRepo.listNotifications(user.id, {
      page,
      limit,
      unreadOnly: options.unreadOnly,
    });
    const entryIds = Array.from(
      new Set(
        items
          .filter((n) => FORM_NOTIFICATION_TYPES.has(n.type) && n.resourceId)
          .map((n) => n.resourceId as string)
      )
    );
    const contextMap =
      entryIds.length > 0
        ? await this.deps.notifRepo.resolveFormContextForEntries(entryIds)
        : new Map();
    const enriched: EnrichedNotification[] = items.map((n) => {
      if (!FORM_NOTIFICATION_TYPES.has(n.type) || !n.resourceId) return n;
      const ctx = contextMap.get(n.resourceId);
      return {
        ...n,
        formId: ctx?.formId ?? null,
        folderId: ctx?.folderId ?? null,
      };
    });
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return {
      notifications: enriched,
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async getUnreadCount(principal: Principal): Promise<{ unreadCount: number }> {
    const user = this.assertHumanUser(principal);
    const unreadCount = await this.deps.notifRepo.countUnread(user.id);
    return { unreadCount };
  }

  public async markAsRead(id: string, principal: Principal) {
    const user = this.assertHumanUser(principal);
    const updated = await this.deps.notifRepo.markAsRead(id, user.id);
    if (!updated) throw AppError.notFound('Notificación no encontrada.', 'NOTIFICATION_NOT_FOUND');
    return updated;
  }

  public async markAllAsRead(principal: Principal): Promise<{ updatedCount: number }> {
    const user = this.assertHumanUser(principal);
    const updatedCount = await this.deps.notifRepo.markAllAsRead(user.id);
    return { updatedCount };
  }

  public async clearRead(principal: Principal): Promise<{ deletedCount: number }> {
    const user = this.assertHumanUser(principal);
    const deletedCount = await this.deps.notifRepo.clearRead(user.id);
    return { deletedCount };
  }

  public async deleteNotification(id: string, principal: Principal): Promise<{ deleted: boolean }> {
    const user = this.assertHumanUser(principal);
    const deleted = await this.deps.notifRepo.deleteNotification(id, user.id);
    if (!deleted) throw AppError.notFound('Notificación no encontrada.', 'NOTIFICATION_NOT_FOUND');
    return { deleted: true };
  }

  public async subscribeToForm(
    formId: string,
    input: { notifyOnNewEntry?: boolean; notifyOnResolution?: boolean },
    principal: Principal
  ) {
    const user = this.assertHumanUser(principal);
    const form = await this.deps.formsRepo.findFormById(formId);
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(form.folderId);
    if (!FolderAccessPolicy.canReadResource(user, folder)) {
      throw AppError.forbidden('No tienes permisos para suscribirte a este formulario.', 'FORBIDDEN');
    }

    return this.deps.notifRepo.upsertSubscription({
      id: this.deps.idGenerator.uuid(),
      userId: user.id,
      formId: form.id,
      notifyOnNewEntry: input.notifyOnNewEntry ?? true,
      notifyOnResolution: input.notifyOnResolution ?? false,
    });
  }

  public async unsubscribeFromForm(
    formId: string,
    principal: Principal
  ): Promise<{ unsubscribed: boolean }> {
    const user = this.assertHumanUser(principal);
    // Permitir siempre desuscribirse incluso si el acceso a la carpeta ya fue revocado
    await this.deps.notifRepo.deleteSubscription(user.id, formId);
    return { unsubscribed: true };
  }

  public async getSubscription(formId: string, principal: Principal) {
    const user = this.assertHumanUser(principal);
    const sub = await this.deps.notifRepo.findSubscription(user.id, formId);
    return {
      subscribed: Boolean(sub),
      subscription: sub,
    };
  }
}
