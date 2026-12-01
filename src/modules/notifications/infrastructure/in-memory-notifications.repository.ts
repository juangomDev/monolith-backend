import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type {
  FormSubscriptionEntity,
  NotificationEntity,
  NotificationFormContext,
  NotificationsRepositoryPort,
  SubscriberWithUser,
} from '../domain/notification.entity.js';

export class InMemoryNotificationsRepository implements NotificationsRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async createNotification(input: {
    id: string;
    userId: string;
    title: string;
    message: string;
    type: string;
    resourceId?: string | null;
  }): Promise<NotificationEntity> {
    const record: NotificationEntity = {
      id: input.id,
      userId: input.userId,
      title: input.title,
      message: input.message,
      type: input.type,
      resourceId: input.resourceId ?? null,
      read: false,
      createdAt: new Date(),
    };
    this.db.notifications.set(record.id, record);
    return { ...record };
  }

  public async listNotifications(
    userId: string,
    options: { page: number; limit: number; unreadOnly?: boolean }
  ): Promise<{ items: NotificationEntity[]; total: number }> {
    const all = Array.from(this.db.notifications.values())
      .filter((n) => n.userId === userId)
      .filter((n) => (options.unreadOnly ? !n.read : true))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (options.page - 1) * options.limit;
    return {
      items: all.slice(start, start + options.limit).map((n) => ({ ...n })),
      total: all.length,
    };
  }

  public async countUnread(userId: string): Promise<number> {
    let count = 0;
    for (const n of this.db.notifications.values()) {
      if (n.userId === userId && !n.read) count += 1;
    }
    return count;
  }

  public async markAsRead(id: string, userId: string): Promise<NotificationEntity | null> {
    const rec = this.db.notifications.get(id);
    if (!rec || rec.userId !== userId) return null;
    rec.read = true;
    return { ...rec };
  }

  public async markAllAsRead(userId: string): Promise<number> {
    let count = 0;
    for (const n of this.db.notifications.values()) {
      if (n.userId === userId && !n.read) {
        n.read = true;
        count += 1;
      }
    }
    return count;
  }

  public async clearRead(userId: string): Promise<number> {
    let count = 0;
    for (const [id, n] of this.db.notifications) {
      if (n.userId === userId && n.read) {
        this.db.notifications.delete(id);
        count += 1;
      }
    }
    return count;
  }

  public async deleteNotification(id: string, userId: string): Promise<boolean> {
    const rec = this.db.notifications.get(id);
    if (!rec || rec.userId !== userId) return false;
    return this.db.notifications.delete(id);
  }

  public async upsertSubscription(input: {
    id: string;
    userId: string;
    formId: string;
    notifyOnNewEntry: boolean;
    notifyOnResolution: boolean;
  }): Promise<FormSubscriptionEntity> {
    for (const sub of this.db.formSubscriptions.values()) {
      if (sub.userId === input.userId && sub.formId === input.formId) {
        sub.notifyOnNewEntry = input.notifyOnNewEntry;
        sub.notifyOnResolution = input.notifyOnResolution;
        return { ...sub };
      }
    }
    const created: FormSubscriptionEntity = {
      id: input.id,
      userId: input.userId,
      formId: input.formId,
      notifyOnNewEntry: input.notifyOnNewEntry,
      notifyOnResolution: input.notifyOnResolution,
      createdAt: new Date(),
    };
    this.db.formSubscriptions.set(created.id, created);
    return { ...created };
  }

  public async findSubscription(
    userId: string,
    formId: string
  ): Promise<FormSubscriptionEntity | null> {
    for (const sub of this.db.formSubscriptions.values()) {
      if (sub.userId === userId && sub.formId === formId) return { ...sub };
    }
    return null;
  }

  public async deleteSubscription(userId: string, formId: string): Promise<boolean> {
    for (const [id, sub] of this.db.formSubscriptions) {
      if (sub.userId === userId && sub.formId === formId) {
        this.db.formSubscriptions.delete(id);
        return true;
      }
    }
    return false;
  }

  public async deleteSubscriptionsForUserInFolders(
    userId: string,
    folderIds: string[]
  ): Promise<number> {
    const folderSet = new Set(folderIds);
    const affectedFormIds = new Set(
      Array.from(this.db.formDefinitions.values())
        .filter((f) => folderSet.has(f.folderId))
        .map((f) => f.id)
    );
    let count = 0;
    for (const [id, sub] of this.db.formSubscriptions) {
      if (sub.userId === userId && affectedFormIds.has(sub.formId)) {
        this.db.formSubscriptions.delete(id);
        count += 1;
      }
    }
    return count;
  }

  public async listSubscribersForForm(formId: string): Promise<SubscriberWithUser[]> {
    const result: SubscriberWithUser[] = [];
    for (const sub of this.db.formSubscriptions.values()) {
      if (sub.formId !== formId) continue;
      const user = this.db.users.get(sub.userId);
      if (!user) continue;
      result.push({
        ...sub,
        user: { id: user.id, username: user.username, role: user.role, isActive: user.isActive },
      });
    }
    return result;
  }

  public async resolveFormContextForEntries(
    entryIds: string[]
  ): Promise<Map<string, NotificationFormContext>> {
    const map = new Map<string, NotificationFormContext>();
    for (const entryId of entryIds) {
      const entry = this.db.formEntries.get(entryId);
      if (!entry) continue;
      const form = this.db.formDefinitions.get(entry.formId);
      if (!form) continue;
      map.set(entryId, { formId: form.id, folderId: form.folderId });
    }
    return map;
  }
}
