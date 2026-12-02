import type { FolderPermission, FolderType, UserRole } from '../../core/domain/authorization/principal.js';

export interface ApiClientRecord {
  id: string;
  name: string;
  description: string | null;
  keyPrefix: string;
  keyHash: string;
  rateLimit: number;
  isActive: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export interface UserRecord {
  id: string;
  username: string;
  passwordHash: string;
  role: UserRole;
  tokenVersion: number;
  isActive: boolean;
  profile: Record<string, unknown> | null;
  createdById: string | null;
  createdAt: Date;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  createdAt: Date;
}

export interface FolderRecord {
  id: string;
  name: string;
  type: FolderType;
  color: string | null;
  isPrivate: boolean;
  isSystem: boolean;
  parentId: string | null;
  userId: string;
  createdAt: Date;
}

export interface FolderMemberRecord {
  id: string;
  folderId: string;
  userId: string;
  permission: FolderPermission;
  createdAt: Date;
}

export interface ImageRecord {
  id: string;
  shortCode: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  metadataCard: Record<string, unknown> | null;
  storagePath: string;
  folderId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TableRecord {
  id: string;
  shortCode: string;
  tableName: string;
  rowCount: number;
  columnsSchema: unknown;
  metadataCard: Record<string, unknown> | null;
  sizeBytes: number;
  storagePath: string;
  folderId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PdfRecord {
  id: string;
  shortCode: string;
  originalName: string;
  storagePath: string;
  textArtifactPath: string;
  sizeBytes: number;
  pageCount: number;
  isScanned: boolean;
  metadataCard: Record<string, unknown> | null;
  folderId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditLogRecord {
  id: string;
  actorId: string | null;
  actorUsername: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  folderId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: Date;
}

export interface FormDefinitionRecord {
  id: string;
  slug: string;
  title: string;
  entryFieldsSchema: unknown;
  resolutionFieldsSchema: unknown;
  allowedResolutionStates: string[];
  autoResolveWithAi: boolean;
  externalTargetUrl: string | null;
  folderId: string;
  linkedTableId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FormEntryRecord {
  id: string;
  formId: string;
  entryPayload: Record<string, unknown>;
  status: string;
  resolutionPayload: Record<string, unknown> | null;
  resolvedById: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FormSubscriptionRecord {
  id: string;
  userId: string;
  formId: string;
  notifyOnNewEntry: boolean;
  notifyOnResolution: boolean;
  createdAt: Date;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  resourceId: string | null;
  read: boolean;
  createdAt: Date;
}
