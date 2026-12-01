import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type {
  NotificationsRepositoryPort,
  SseBroadcasterPort,
} from '../domain/notification.entity.js';

export interface NotificationsSubscriberDeps {
  eventBus: EventBusPort;
  notifRepo: NotificationsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  sseManager: SseBroadcasterPort;
  idGenerator: IdGeneratorPort;
}

export class NotificationsEventSubscriber {
  private unsubscribers: Array<() => void> = [];

  constructor(private readonly deps: NotificationsSubscriberDeps) {}

  public register(): void {
    this.unregister();
    this.unsubscribers = [
      this.deps.eventBus.on('folder.share.revoked', async ({ folderId, targetUserId }) => {
        const subtree = await this.deps.foldersRepo.collectSubtreeFolderIds(folderId);
        await this.deps.notifRepo.deleteSubscriptionsForUserInFolders(targetUserId, subtree);
      }),
      this.deps.eventBus.on('form.entry.created', async (payload) => {
        await this.dispatchFormNotification({
          formId: payload.formId,
          folderId: payload.folderId,
          entryId: payload.entryId,
          mode: 'NEW_ENTRY',
          title: `Nueva solicitud: ${payload.formTitle}`,
          message: `Se registró una nueva entrada en el formulario "${payload.formTitle}".`,
          type: 'FORM_ENTRY_NEW',
        });
      }),
      this.deps.eventBus.on('form.entry.resolved', async (payload) => {
        await this.dispatchFormNotification({
          formId: payload.formId,
          folderId: payload.folderId,
          entryId: payload.entryId,
          mode: 'RESOLUTION',
          title: `Solicitud resuelta: ${payload.formTitle}`,
          message: `Una entrada en "${payload.formTitle}" fue resuelta con estado ${payload.status}.`,
          type: 'FORM_ENTRY_RESOLVED',
          excludeUserId: payload.resolvedById ?? undefined,
        });
      }),
    ];
  }

  public unregister(): void {
    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];
  }

  private async dispatchFormNotification(input: {
    formId: string;
    folderId: string;
    entryId: string;
    mode: 'NEW_ENTRY' | 'RESOLUTION';
    title: string;
    message: string;
    type: string;
    excludeUserId?: string;
  }): Promise<void> {
    const [folder, subscribers] = await Promise.all([
      this.deps.foldersRepo.findByIdWithContext(input.folderId),
      this.deps.notifRepo.listSubscribersForForm(input.formId),
    ]);
    if (!folder) return;

    for (const sub of subscribers) {
      if (!sub.user.isActive) continue;
      if (input.excludeUserId && sub.userId === input.excludeUserId) continue;
      if (input.mode === 'NEW_ENTRY' && !sub.notifyOnNewEntry) continue;
      if (input.mode === 'RESOLUTION' && !sub.notifyOnResolution) continue;

      // Re-verificar permiso de lectura actual (defensa en profundidad P-08)
      const canRead = FolderAccessPolicy.canRead(
        { kind: 'USER', id: sub.user.id, username: sub.user.username, role: sub.user.role },
        folder
      );
      if (!canRead) {
        await this.deps.notifRepo.deleteSubscription(sub.userId, input.formId);
        continue;
      }

      const saved = await this.deps.notifRepo.createNotification({
        id: this.deps.idGenerator.uuid(),
        userId: sub.userId,
        title: input.title.slice(0, 120),
        message: input.message,
        type: input.type,
        resourceId: input.entryId,
      });

      this.deps.sseManager.sendToUser(sub.userId, 'notification', {
        ...saved,
        formId: input.formId,
        folderId: input.folderId,
      });
    }
  }
}
