import {
  FolderAccessPolicy,
  type FolderHierarchyNode,
} from '../../core/domain/authorization/folder-access.policy.js';
import type { Principal, VisibilityScope } from '../../core/domain/authorization/principal.js';
import type {
  ApiClientRecord,
  AuditLogRecord,
  FolderMemberRecord,
  FolderRecord,
  FormDefinitionRecord,
  FormEntryRecord,
  FormSubscriptionRecord,
  ImageRecord,
  NotificationRecord,
  PdfRecord,
  RefreshTokenRecord,
  TableRecord,
  UserRecord,
} from './in-memory-records.js';

export interface InMemorySnapshot {
  apiClients: Map<string, ApiClientRecord>;
  users: Map<string, UserRecord>;
  refreshTokens: Map<string, RefreshTokenRecord>;
  folders: Map<string, FolderRecord>;
  folderMembers: Map<string, FolderMemberRecord>;
  images: Map<string, ImageRecord>;
  tables: Map<string, TableRecord>;
  pdfs: Map<string, PdfRecord>;
  auditLogs: Map<string, AuditLogRecord>;
  formDefinitions: Map<string, FormDefinitionRecord>;
  formEntries: Map<string, FormEntryRecord>;
  formSubscriptions: Map<string, FormSubscriptionRecord>;
  notifications: Map<string, NotificationRecord>;
}

export class InMemoryDatabase {
  public apiClients = new Map<string, ApiClientRecord>();
  public users = new Map<string, UserRecord>();
  public refreshTokens = new Map<string, RefreshTokenRecord>();
  public folders = new Map<string, FolderRecord>();
  public folderMembers = new Map<string, FolderMemberRecord>();
  public images = new Map<string, ImageRecord>();
  public tables = new Map<string, TableRecord>();
  public pdfs = new Map<string, PdfRecord>();
  public auditLogs = new Map<string, AuditLogRecord>();
  public formDefinitions = new Map<string, FormDefinitionRecord>();
  public formEntries = new Map<string, FormEntryRecord>();
  public formSubscriptions = new Map<string, FormSubscriptionRecord>();
  public notifications = new Map<string, NotificationRecord>();

  public snapshot(): InMemorySnapshot {
    return structuredClone({
      apiClients: this.apiClients,
      users: this.users,
      refreshTokens: this.refreshTokens,
      folders: this.folders,
      folderMembers: this.folderMembers,
      images: this.images,
      tables: this.tables,
      pdfs: this.pdfs,
      auditLogs: this.auditLogs,
      formDefinitions: this.formDefinitions,
      formEntries: this.formEntries,
      formSubscriptions: this.formSubscriptions,
      notifications: this.notifications,
    });
  }

  public restore(snap: InMemorySnapshot): void {
    this.apiClients = snap.apiClients;
    this.users = snap.users;
    this.refreshTokens = snap.refreshTokens;
    this.folders = snap.folders;
    this.folderMembers = snap.folderMembers;
    this.images = snap.images;
    this.tables = snap.tables;
    this.pdfs = snap.pdfs;
    this.auditLogs = snap.auditLogs;
    this.formDefinitions = snap.formDefinitions;
    this.formEntries = snap.formEntries;
    this.formSubscriptions = snap.formSubscriptions;
    this.notifications = snap.notifications;
  }

  public buildFolderNode(folderId: string, visited = new Set<string>()): FolderHierarchyNode | null {
    if (visited.has(folderId)) return null;
    const folder = this.folders.get(folderId);
    if (!folder) return null;

    visited.add(folderId);
    const members = Array.from(this.folderMembers.values())
      .filter((m) => m.folderId === folder.id)
      .map((m) => ({ userId: m.userId, permission: m.permission }));

    const parent = folder.parentId ? this.buildFolderNode(folder.parentId, visited) : null;

    return {
      id: folder.id,
      userId: folder.userId,
      type: folder.type,
      isPrivate: folder.isPrivate,
      isSystem: folder.isSystem,
      name: folder.name,
      parentId: folder.parentId,
      members,
      parent,
    };
  }

  public isFolderVisibleToScope(folderId: string | null, scope: VisibilityScope): boolean {
    if (scope.kind === 'ALL') return true;
    if (!folderId) return false;
    const node = this.buildFolderNode(folderId);
    if (!node) return false;

    const syntheticPrincipal: Principal =
      scope.kind === 'MANAGER'
        ? { kind: 'USER', id: scope.userId, username: '', role: 'MANAGER' }
        : { kind: 'USER', id: scope.userId, username: '', role: 'COLLABORATOR' };

    return FolderAccessPolicy.canRead(syntheticPrincipal, node);
  }

  public collectDescendantFolderIds(rootFolderId: string): string[] {
    const collected = new Set<string>();
    const queue = [rootFolderId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (collected.has(current) || !this.folders.has(current)) continue;
      collected.add(current);
      for (const f of this.folders.values()) {
        if (f.parentId === current && !collected.has(f.id)) {
          queue.push(f.id);
        }
      }
    }

    return Array.from(collected);
  }

  public deleteFormCascade(formId: string): void {
    this.formDefinitions.delete(formId);
    for (const [id, entry] of this.formEntries) {
      if (entry.formId === formId) this.formEntries.delete(id);
    }
    for (const [id, sub] of this.formSubscriptions) {
      if (sub.formId === formId) this.formSubscriptions.delete(id);
    }
  }

  public deleteTableCascade(tableId: string): void {
    this.tables.delete(tableId);
    for (const form of this.formDefinitions.values()) {
      if (form.linkedTableId === tableId) {
        form.linkedTableId = null;
      }
    }
  }

  public deleteFolderCascade(rootFolderId: string): string[] {
    const folderIds = this.collectDescendantFolderIds(rootFolderId);
    const idSet = new Set(folderIds);

    for (const [id, form] of this.formDefinitions) {
      if (idSet.has(form.folderId)) {
        this.deleteFormCascade(id);
      }
    }
    for (const [id, img] of this.images) {
      if (img.folderId && idSet.has(img.folderId)) this.images.delete(id);
    }
    for (const [id, tbl] of this.tables) {
      if (tbl.folderId && idSet.has(tbl.folderId)) this.deleteTableCascade(id);
    }
    for (const [id, pdf] of this.pdfs) {
      if (pdf.folderId && idSet.has(pdf.folderId)) this.pdfs.delete(id);
    }
    for (const [id, mem] of this.folderMembers) {
      if (idSet.has(mem.folderId)) this.folderMembers.delete(id);
    }
    for (const id of folderIds) {
      this.folders.delete(id);
    }

    return folderIds;
  }

  public deleteUserCascade(userId: string): void {
    const ownedFolderIds = Array.from(this.folders.values())
      .filter((f) => f.userId === userId)
      .map((f) => f.id);
    for (const fid of ownedFolderIds) {
      this.deleteFolderCascade(fid);
    }
    for (const [id, mem] of this.folderMembers) {
      if (mem.userId === userId) this.folderMembers.delete(id);
    }
    for (const [id, rt] of this.refreshTokens) {
      if (rt.userId === userId) this.refreshTokens.delete(id);
    }
    for (const [id, sub] of this.formSubscriptions) {
      if (sub.userId === userId) this.formSubscriptions.delete(id);
    }
    for (const [id, notif] of this.notifications) {
      if (notif.userId === userId) this.notifications.delete(id);
    }
    for (const u of this.users.values()) {
      if (u.createdById === userId) u.createdById = null;
    }
    for (const entry of this.formEntries.values()) {
      if (entry.resolvedById === userId) entry.resolvedById = null;
    }
    this.users.delete(userId);
  }
}
