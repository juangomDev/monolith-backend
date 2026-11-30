export interface AuditLogEntity {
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

export interface AuditListFilter {
  managerScope?: {
    managerId: string;
    ownedFolderIds: string[];
  };
  action?: string;
  resourceType?: string;
  folderId?: string;
  actorId?: string;
  from?: Date;
  to?: Date;
  search?: string;
  page?: number;
  limit?: number;
}

export interface AuditRepositoryPort {
  create(entry: Omit<AuditLogEntity, 'createdAt'>): Promise<AuditLogEntity>;
  findOwnedFolderIdsForManager(managerId: string): Promise<string[]>;
  list(filter: AuditListFilter): Promise<{ items: AuditLogEntity[]; total: number }>;
}

export interface AuditExporterPort {
  exportLogs(
    items: AuditLogEntity[],
    format: 'csv' | 'xlsx'
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }>;
}
