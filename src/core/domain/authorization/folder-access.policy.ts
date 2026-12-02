import type {
  EffectivePermission,
  FolderPermission,
  FolderType,
  Principal,
  VisibilityScope,
} from './principal.js';

export interface FolderMemberEntry {
  readonly userId: string;
  readonly permission: FolderPermission;
}

export interface FolderHierarchyNode {
  readonly id: string;
  readonly userId: string;
  readonly type: FolderType;
  readonly isPrivate: boolean;
  readonly isSystem: boolean;
  readonly name: string;
  readonly parentId: string | null;
  readonly members?: readonly FolderMemberEntry[];
  readonly parent?: FolderHierarchyNode | null;
}

export class FolderAccessPolicy {
  public static getAncestryChain(folder: FolderHierarchyNode): FolderHierarchyNode[] {
    const chain: FolderHierarchyNode[] = [];
    const visited = new Set<string>();
    let current: FolderHierarchyNode | null | undefined = folder;

    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      chain.push(current);
      current = current.parent ?? null;
    }

    return chain;
  }

  public static getRootNode(folder: FolderHierarchyNode): FolderHierarchyNode {
    const chain = this.getAncestryChain(folder);
    return chain[chain.length - 1] ?? folder;
  }

  public static getDepth(folder: FolderHierarchyNode): number {
    return this.getAncestryChain(folder).length;
  }

  public static isInSystemVault(folder: FolderHierarchyNode): boolean {
    return this.getAncestryChain(folder).some((node) => node.isSystem);
  }

  public static isEffectivelyPrivate(folder: FolderHierarchyNode): boolean {
    return this.getAncestryChain(folder).some((node) => node.isPrivate);
  }

  public static resolveRootOwnerId(folder: FolderHierarchyNode): string {
    return this.getRootNode(folder).userId;
  }

  public static isTreeOwner(principal: Principal, folder: FolderHierarchyNode): boolean {
    if (principal.kind !== 'USER') return false;
    if (this.isInSystemVault(folder)) return false;
    return this.resolveRootOwnerId(folder) === principal.id;
  }

  public static resolveEffectivePermission(
    principal: Principal,
    folder: FolderHierarchyNode
  ): EffectivePermission | null {
    if (principal.kind === 'API_KEY') {
      return 'ADMIN';
    }

    if (principal.role === 'ADMIN') {
      return 'ADMIN';
    }

    if (this.isInSystemVault(folder)) {
      return 'READ';
    }

    if (principal.role === 'MANAGER' && this.resolveRootOwnerId(folder) === principal.id) {
      return 'EDIT';
    }

    const chain = this.getAncestryChain(folder);
    for (const node of chain) {
      const membership = node.members?.find((m) => m.userId === principal.id);
      if (membership) {
        return membership.permission;
      }
    }

    return null;
  }

  public static canRead(principal: Principal, folder: FolderHierarchyNode): boolean {
    return this.resolveEffectivePermission(principal, folder) !== null;
  }

  public static canResolveFormEntries(principal: Principal, folder: FolderHierarchyNode | null): boolean {
    if (folder === null) {
      return principal.kind === 'API_KEY' || principal.role === 'ADMIN';
    }
    const perm = this.resolveEffectivePermission(principal, folder);
    return perm === 'ADMIN' || perm === 'EDIT' || perm === 'RESOLVE';
  }

  public static canWriteAssets(principal: Principal, folder: FolderHierarchyNode): boolean {
    const perm = this.resolveEffectivePermission(principal, folder);
    return perm === 'ADMIN' || perm === 'EDIT';
  }

  public static canCreateSubfolder(principal: Principal, parentFolder: FolderHierarchyNode): boolean {
    if (this.getDepth(parentFolder) >= 3) return false;
    return this.canWriteAssets(principal, parentFolder);
  }

  public static canManageFolderEntity(principal: Principal, folder: FolderHierarchyNode): boolean {
    if (folder.isSystem) return false;
    if (principal.kind === 'API_KEY') return true;
    if (principal.role === 'ADMIN') return true;
    if (principal.role === 'MANAGER') {
      return this.isTreeOwner(principal, folder);
    }
    return false;
  }

  public static canShareFolder(principal: Principal, folder: FolderHierarchyNode): boolean {
    if (this.isInSystemVault(folder)) return false;
    if (principal.kind === 'API_KEY') return false;
    if (principal.role === 'ADMIN') return true;
    if (principal.role === 'MANAGER') {
      return this.isTreeOwner(principal, folder);
    }
    return false;
  }

  public static canDeleteFormOrEntry(principal: Principal, folder: FolderHierarchyNode): boolean {
    if (principal.kind === 'API_KEY') return true;
    if (principal.role === 'ADMIN') return true;
    if (principal.role === 'MANAGER') {
      return this.isTreeOwner(principal, folder);
    }
    return false;
  }

  public static canMoveFolderToParent(
    principal: Principal,
    folder: FolderHierarchyNode,
    targetParent: FolderHierarchyNode | null
  ): boolean {
    if (folder.isSystem) return false;
    if (principal.kind === 'API_KEY') return true;
    if (principal.role === 'ADMIN') return true;
    if (principal.role === 'MANAGER') {
      if (!this.isTreeOwner(principal, folder)) return false;
      if (targetParent === null) return true;
      return this.isTreeOwner(principal, targetParent);
    }
    return false;
  }

  public static canReadResource(principal: Principal, folder: FolderHierarchyNode | null): boolean {
    if (folder === null) {
      return principal.kind === 'API_KEY' || principal.role === 'ADMIN';
    }
    return this.canRead(principal, folder);
  }

  public static canWriteResource(principal: Principal, folder: FolderHierarchyNode | null): boolean {
    if (folder === null) {
      return principal.kind === 'API_KEY' || principal.role === 'ADMIN';
    }
    return this.canWriteAssets(principal, folder);
  }

  public static canAccessGovernance(principal: Principal): boolean {
    return principal.kind === 'USER' && principal.role === 'ADMIN';
  }

  public static canAccessPersonalFeatures(principal: Principal): boolean {
    return principal.kind === 'USER';
  }

  public static buildVisibilityScope(principal: Principal): VisibilityScope {
    if (principal.kind === 'API_KEY' || principal.role === 'ADMIN') {
      return { kind: 'ALL' };
    }
    if (principal.role === 'MANAGER') {
      return { kind: 'MANAGER', userId: principal.id };
    }
    return { kind: 'COLLABORATOR', userId: principal.id };
  }
}
