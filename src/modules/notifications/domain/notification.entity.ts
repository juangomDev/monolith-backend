import type { UserRole } from '../../../core/domain/authorization/principal.js';

export interface NotificationEntity {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  resourceId: string | null;
  read: boolean;
  createdAt: Date;
}

export interface NotificationFormContext {
  formId: string;
  folderId: string;
}

export interface EnrichedNotification extends NotificationEntity {
  formId?: string | null;
  folderId?: string | null;
}

export interface FormSubscriptionEntity {
  id: string;
  userId: string;
  formId: string;
  notifyOnNewEntry: boolean;
  notifyOnResolution: boolean;
  createdAt: Date;
}

export interface SubscriberWithUser extends FormSubscriptionEntity {
  user: {
    id: string;
    username: string;
    role: UserRole;
    isActive: boolean;
  };
}

export interface NotificationsRepositoryPort {
  createNotification(input: {
    id: string;
    userId: string;
    title: string;
    message: string;
    type: string;
    resourceId?: string | null;
  }): Promise<NotificationEntity>;
  listNotifications(
    userId: string,
    options: { page: number; limit: number; unreadOnly?: boolean }
  ): Promise<{ items: NotificationEntity[]; total: number }>;
  countUnread(userId: string): Promise<number>;
  markAsRead(id: string, userId: string): Promise<NotificationEntity | null>;
  markAllAsRead(userId: string): Promise<number>;
  clearRead(userId: string): Promise<number>;
  deleteNotification(id: string, userId: string): Promise<boolean>;
  upsertSubscription(input: {
    id: string;
    userId: string;
    formId: string;
    notifyOnNewEntry: boolean;
    notifyOnResolution: boolean;
  }): Promise<FormSubscriptionEntity>;
  findSubscription(userId: string, formId: string): Promise<FormSubscriptionEntity | null>;
  deleteSubscription(userId: string, formId: string): Promise<boolean>;
  deleteSubscriptionsForUserInFolders(userId: string, folderIds: string[]): Promise<number>;
  listSubscribersForForm(formId: string): Promise<SubscriberWithUser[]>;
  /** Resuelve por lote `{ formId, folderId }` para notificaciones de entradas de formulario. */
  resolveFormContextForEntries(entryIds: string[]): Promise<Map<string, NotificationFormContext>>;
}

export interface SseBroadcasterPort {
  sendToUser(userId: string, eventName: string, payload: unknown): void;
  teardown(): void;
}
