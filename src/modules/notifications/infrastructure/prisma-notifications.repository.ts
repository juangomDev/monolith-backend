import type { PrismaClient } from '@prisma/client';
import type {
  FormSubscriptionEntity,
  NotificationEntity,
  NotificationFormContext,
  NotificationsRepositoryPort,
  SubscriberWithUser,
} from '../domain/notification.entity.js';

export class PrismaNotificationsRepository implements NotificationsRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async createNotification(input: {
    id: string;
    userId: string;
    title: string;
    message: string;
    type: string;
    resourceId?: string | null;
  }): Promise<NotificationEntity> {
    return this.prisma.notification.create({
      data: {
        id: input.id,
        userId: input.userId,
        title: input.title,
        message: input.message,
        type: input.type,
        resourceId: input.resourceId ?? null,
      },
    });
  }

  public async listNotifications(
    userId: string,
    options: { page: number; limit: number; unreadOnly?: boolean }
  ): Promise<{ items: NotificationEntity[]; total: number }> {
    const where = { userId, ...(options.unreadOnly ? { read: false } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (options.page - 1) * options.limit,
        take: options.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return { items, total };
  }

  public async countUnread(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, read: false } });
  }

  public async markAsRead(id: string, userId: string): Promise<NotificationEntity | null> {
    const res = await this.prisma.notification.updateMany({
      where: { id, userId },
      data: { read: true },
    });
    if (res.count === 0) return null;
    return this.prisma.notification.findUnique({ where: { id } });
  }

  public async markAllAsRead(userId: string): Promise<number> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
    return res.count;
  }

  public async clearRead(userId: string): Promise<number> {
    const res = await this.prisma.notification.deleteMany({
      where: { userId, read: true },
    });
    return res.count;
  }

  public async deleteNotification(id: string, userId: string): Promise<boolean> {
    const res = await this.prisma.notification.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }

  public async upsertSubscription(input: {
    id: string;
    userId: string;
    formId: string;
    notifyOnNewEntry: boolean;
    notifyOnResolution: boolean;
  }): Promise<FormSubscriptionEntity> {
    return this.prisma.formSubscription.upsert({
      where: { userId_formId: { userId: input.userId, formId: input.formId } },
      create: input,
      update: {
        notifyOnNewEntry: input.notifyOnNewEntry,
        notifyOnResolution: input.notifyOnResolution,
      },
    });
  }

  public async findSubscription(
    userId: string,
    formId: string
  ): Promise<FormSubscriptionEntity | null> {
    return this.prisma.formSubscription.findUnique({
      where: { userId_formId: { userId, formId } },
    });
  }

  public async deleteSubscription(userId: string, formId: string): Promise<boolean> {
    const res = await this.prisma.formSubscription.deleteMany({ where: { userId, formId } });
    return res.count > 0;
  }

  public async deleteSubscriptionsForUserInFolders(
    userId: string,
    folderIds: string[]
  ): Promise<number> {
    if (folderIds.length === 0) return 0;
    const res = await this.prisma.formSubscription.deleteMany({
      where: { userId, form: { folderId: { in: folderIds } } },
    });
    return res.count;
  }

  public async listSubscribersForForm(formId: string): Promise<SubscriberWithUser[]> {
    return this.prisma.formSubscription.findMany({
      where: { formId },
      include: { user: { select: { id: true, username: true, role: true, isActive: true } } },
    });
  }

  public async resolveFormContextForEntries(
    entryIds: string[]
  ): Promise<Map<string, NotificationFormContext>> {
    const map = new Map<string, NotificationFormContext>();
    if (entryIds.length === 0) return map;
    const rows = await this.prisma.formEntry.findMany({
      where: { id: { in: entryIds } },
      select: { id: true, formId: true, form: { select: { folderId: true } } },
    });
    for (const row of rows) {
      map.set(row.id, { formId: row.formId, folderId: row.form.folderId });
    }
    return map;
  }
}
