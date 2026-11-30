export interface AuditLogInput {
  actorId?: string | null;
  actorUsername: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  folderId?: string | null;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

export interface AuditLoggerPort {
  log(input: AuditLogInput): Promise<void>;
}
