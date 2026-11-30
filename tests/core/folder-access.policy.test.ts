import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Principal } from '../../src/core/domain/authorization/principal.js';
import {
  FolderAccessPolicy,
  type FolderHierarchyNode,
} from '../../src/core/domain/authorization/folder-access.policy.js';

describe('Core Authorization: FolderAccessPolicy (Aislamiento Estricto por Espacio de Trabajo)', () => {
  const admin: Principal = { kind: 'USER', id: 'u-admin', username: 'admin', role: 'ADMIN' };
  const managerA: Principal = { kind: 'USER', id: 'u-mgr-a', username: 'mgr_a', role: 'MANAGER' };
  const managerB: Principal = { kind: 'USER', id: 'u-mgr-b', username: 'mgr_b', role: 'MANAGER' };
  const collab: Principal = { kind: 'USER', id: 'u-collab', username: 'collab', role: 'COLLABORATOR' };
  const apiKey: Principal = { kind: 'API_KEY', clientId: 'c-1', name: 'ruralidad-script', rateLimit: 100 };

  const sharedRoot: FolderHierarchyNode = {
    id: 'f-shared',
    userId: 'u-admin',
    type: 'CONTAINER',
    isPrivate: false,
    isSystem: true,
    name: 'shared',
    parentId: null,
    members: [],
    parent: null,
  };

  const sharedChildPdf: FolderHierarchyNode = {
    id: 'f-shared-pdf',
    userId: 'u-admin',
    type: 'PDF',
    isPrivate: false,
    isSystem: false,
    name: 'Manuales',
    parentId: 'f-shared',
    members: [],
    parent: sharedRoot,
  };

  const mgrARootPrivate: FolderHierarchyNode = {
    id: 'f-a-root',
    userId: 'u-mgr-a',
    type: 'CONTAINER',
    isPrivate: true,
    isSystem: false,
    name: 'mgr_a',
    parentId: null,
    members: [],
    parent: null,
  };

  const mgrAChildFlagFalse: FolderHierarchyNode = {
    id: 'f-a-child',
    userId: 'u-mgr-a',
    type: 'TABLE',
    isPrivate: false,
    isSystem: false,
    name: 'Salarios',
    parentId: 'f-a-root',
    members: [],
    parent: mgrARootPrivate,
  };

  it('P-01: MANAGER B NO puede ver ni leer subcarpeta ni carpeta raíz de MANAGER A aunque isPrivate sea false', () => {
    const publicRootA: FolderHierarchyNode = { ...mgrARootPrivate, id: 'f-a-pub', isPrivate: false };

    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(managerB, publicRootA), null);
    assert.strictEqual(FolderAccessPolicy.canRead(managerB, publicRootA), false);
    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(managerB, mgrAChildFlagFalse), null);
    assert.strictEqual(FolderAccessPolicy.canRead(managerB, mgrAChildFlagFalse), false);
  });

  it('P-02: bóveda shared y sus subcarpetas de Nivel 2/3 son visibles en READ para COLLABORATOR y MANAGER, y ADMIN puede gestionarlas', () => {
    const sharedGrandChild: FolderHierarchyNode = {
      id: 'f-shared-gc',
      userId: 'u-admin',
      type: 'PDF',
      isPrivate: false,
      isSystem: false,
      name: '2026',
      parentId: 'f-shared-pdf',
      members: [],
      parent: sharedChildPdf,
    };

    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(collab, sharedRoot), 'READ');
    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(collab, sharedChildPdf), 'READ');
    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(collab, sharedGrandChild), 'READ');
    assert.strictEqual(FolderAccessPolicy.canWriteAssets(collab, sharedChildPdf), false);
    assert.strictEqual(FolderAccessPolicy.canCreateSubfolder(collab, sharedRoot), false);

    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(managerA, sharedChildPdf), 'READ');
    assert.strictEqual(FolderAccessPolicy.canWriteAssets(managerA, sharedChildPdf), false);

    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(admin, sharedChildPdf), 'ADMIN');
    assert.strictEqual(FolderAccessPolicy.canWriteAssets(admin, sharedChildPdf), true);
    assert.strictEqual(FolderAccessPolicy.canManageFolderEntity(admin, sharedChildPdf), true);
    assert.strictEqual(FolderAccessPolicy.canManageFolderEntity(admin, sharedRoot), false);
  });

  it('P-05: Control Supremo del MANAGER dueño del árbol permite ver, editar, compartir y borrar subcarpetas incluso si userId difiere', () => {
    const guestSubfolder: FolderHierarchyNode = {
      id: 'f-guest-sub',
      userId: 'u-mgr-b',
      type: 'IMAGE',
      isPrivate: true,
      isSystem: false,
      name: 'Sub de Invitado',
      parentId: 'f-a-root',
      members: [],
      parent: mgrARootPrivate,
    };

    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(managerA, guestSubfolder), 'EDIT');
    assert.strictEqual(FolderAccessPolicy.isTreeOwner(managerA, guestSubfolder), true);
    assert.strictEqual(FolderAccessPolicy.canManageFolderEntity(managerA, guestSubfolder), true);
    assert.strictEqual(FolderAccessPolicy.canShareFolder(managerA, guestSubfolder), true);
    assert.strictEqual(FolderAccessPolicy.canDeleteFormOrEntry(managerA, guestSubfolder), true);
    assert.strictEqual(FolderAccessPolicy.resolveRootOwnerId(guestSubfolder), 'u-mgr-a');
  });

  it('P-04 y P-07: membresía más cercana tiene precedencia (hijo sobreescribe padre, padre sobreescribe abuelo) y MANAGER compartido con EDIT puede escribir en carpeta privada', () => {
    const grandParentEdit: FolderHierarchyNode = {
      ...mgrARootPrivate,
      members: [
        { userId: collab.id, permission: 'EDIT' },
        { userId: managerB.id, permission: 'EDIT' },
      ],
    };
    const parentReadOverride: FolderHierarchyNode = {
      id: 'f-p-read',
      userId: 'u-mgr-a',
      type: 'IMAGE',
      isPrivate: true,
      isSystem: false,
      name: 'Sensible',
      parentId: grandParentEdit.id,
      members: [{ userId: collab.id, permission: 'READ' }],
      parent: grandParentEdit,
    };
    const childNoDirectMember: FolderHierarchyNode = {
      id: 'f-c-none',
      userId: 'u-mgr-a',
      type: 'IMAGE',
      isPrivate: true,
      isSystem: false,
      name: 'Nieto',
      parentId: parentReadOverride.id,
      members: [],
      parent: parentReadOverride,
    };

    // Collab: abuelo EDIT, pero padre restringe a READ -> nieto hereda READ (más cercano gana)
    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(collab, childNoDirectMember), 'READ');
    assert.strictEqual(FolderAccessPolicy.canWriteAssets(collab, childNoDirectMember), false);

    // Manager B: abuelo EDIT, sin restricción en padre -> nieto hereda EDIT aunque sea privada
    assert.strictEqual(FolderAccessPolicy.resolveEffectivePermission(managerB, childNoDirectMember), 'EDIT');
    assert.strictEqual(FolderAccessPolicy.canWriteAssets(managerB, childNoDirectMember), true);
    assert.strictEqual(FolderAccessPolicy.canManageFolderEntity(managerB, childNoDirectMember), false);
    assert.strictEqual(FolderAccessPolicy.canShareFolder(managerB, childNoDirectMember), false);
  });

  it('COLLABORATOR con EDIT puede operar activos y crear subcarpetas (< nivel 3), pero NO administrar ni borrar carpetas', () => {
    const sharedWithCollab: FolderHierarchyNode = {
      ...mgrAChildFlagFalse,
      members: [{ userId: collab.id, permission: 'EDIT' }],
    };

    assert.strictEqual(FolderAccessPolicy.canWriteAssets(collab, sharedWithCollab), true);
    assert.strictEqual(FolderAccessPolicy.canCreateSubfolder(collab, sharedWithCollab), true);
    assert.strictEqual(FolderAccessPolicy.canManageFolderEntity(collab, sharedWithCollab), false);
    assert.strictEqual(FolderAccessPolicy.canShareFolder(collab, sharedWithCollab), false);
    assert.strictEqual(FolderAccessPolicy.canDeleteFormOrEntry(collab, sharedWithCollab), false);
  });

  it('P-06: recursos sin carpeta (folder === null) son fail-closed para MANAGER y COLLABORATOR', () => {
    assert.strictEqual(FolderAccessPolicy.canReadResource(managerA, null), false);
    assert.strictEqual(FolderAccessPolicy.canWriteResource(managerA, null), false);
    assert.strictEqual(FolderAccessPolicy.canReadResource(collab, null), false);
    assert.strictEqual(FolderAccessPolicy.canWriteResource(collab, null), false);

    assert.strictEqual(FolderAccessPolicy.canReadResource(admin, null), true);
    assert.strictEqual(FolderAccessPolicy.canWriteResource(admin, null), true);
    assert.strictEqual(FolderAccessPolicy.canReadResource(apiKey, null), true);
    assert.strictEqual(FolderAccessPolicy.canWriteResource(apiKey, null), true);
  });

  it('Reubicación de carpetas: MANAGER solo puede mover dentro de su propio árbol; ADMIN puede mover entre dueños', () => {
    const mgrBRoot: FolderHierarchyNode = {
      id: 'f-b-root',
      userId: 'u-mgr-b',
      type: 'CONTAINER',
      isPrivate: true,
      isSystem: false,
      name: 'mgr_b',
      parentId: null,
      members: [{ userId: managerA.id, permission: 'EDIT' }],
      parent: null,
    };

    assert.strictEqual(FolderAccessPolicy.canMoveFolderToParent(managerA, mgrAChildFlagFalse, mgrARootPrivate), true);
    assert.strictEqual(FolderAccessPolicy.canMoveFolderToParent(managerA, mgrAChildFlagFalse, null), true);
    assert.strictEqual(FolderAccessPolicy.canMoveFolderToParent(managerA, mgrAChildFlagFalse, mgrBRoot), false);
    assert.strictEqual(FolderAccessPolicy.canMoveFolderToParent(managerA, mgrAChildFlagFalse, sharedRoot), false);

    assert.strictEqual(FolderAccessPolicy.canMoveFolderToParent(admin, mgrAChildFlagFalse, mgrBRoot), true);
    assert.strictEqual(FolderAccessPolicy.canMoveFolderToParent(admin, mgrAChildFlagFalse, sharedRoot), true);
    assert.strictEqual(FolderAccessPolicy.canMoveFolderToParent(admin, sharedRoot, mgrBRoot), false);
  });

  it('API_KEY tiene acceso operativo pero está bloqueada en gobernanza (/users, /api-keys, /audit-logs, /notifications)', () => {
    assert.strictEqual(FolderAccessPolicy.canAccessGovernance(admin), true);
    assert.strictEqual(FolderAccessPolicy.canAccessGovernance(apiKey), false);
    assert.strictEqual(FolderAccessPolicy.canAccessGovernance(managerA), false);
    assert.strictEqual(FolderAccessPolicy.canAccessGovernance(collab), false);
  });

  it('buildVisibilityScope genera la especificación canónica por principal', () => {
    assert.deepStrictEqual(FolderAccessPolicy.buildVisibilityScope(admin), { kind: 'ALL' });
    assert.deepStrictEqual(FolderAccessPolicy.buildVisibilityScope(apiKey), { kind: 'ALL' });
    assert.deepStrictEqual(FolderAccessPolicy.buildVisibilityScope(managerA), {
      kind: 'MANAGER',
      userId: 'u-mgr-a',
    });
    assert.deepStrictEqual(FolderAccessPolicy.buildVisibilityScope(collab), {
      kind: 'COLLABORATOR',
      userId: 'u-collab',
    });
  });

  it('isEffectivelyPrivate detecta privacidad directa o heredada de ancestros', () => {
    assert.strictEqual(FolderAccessPolicy.isEffectivelyPrivate(mgrAChildFlagFalse), true);
    assert.strictEqual(FolderAccessPolicy.isEffectivelyPrivate(sharedChildPdf), false);
  });
});
