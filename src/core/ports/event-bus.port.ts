export interface DomainEventMap {
  'form.entry.created': {
    formId: string;
    formTitle: string;
    formSlug: string;
    folderId: string;
    entryId: string;
    entryPayload: Record<string, unknown>;
    createdAt: string;
  };
  'form.entry.resolved': {
    formId: string;
    formTitle: string;
    formSlug: string;
    folderId: string;
    entryId: string;
    status: string;
    resolvedById: string | null;
    resolvedByUsername: string;
    resolvedAt: string;
  };
  'folder.share.revoked': {
    folderId: string;
    targetUserId: string;
  };
  'folder.deleted': {
    folderId: string;
    deletedFolderIds: string[];
  };
  'table.mutated': {
    tableId: string;
    folderId: string | null;
  };
  'pdf.mutated': {
    pdfId: string;
    folderId: string | null;
  };
}

export type DomainEventName = keyof DomainEventMap;

export type DomainEventHandler<K extends DomainEventName> = (
  payload: DomainEventMap[K]
) => void | Promise<void>;

export interface EventBusPort {
  emit<K extends DomainEventName>(event: K, payload: DomainEventMap[K]): void;
  on<K extends DomainEventName>(event: K, handler: DomainEventHandler<K>): () => void;
  off<K extends DomainEventName>(event: K, handler: DomainEventHandler<K>): void;
  removeAllListeners(): void;
}
