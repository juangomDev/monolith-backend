import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { FolderAccessPolicy } from '../src/core/domain/authorization/folder-access.policy.js';
import { DEV_TEST_API_KEY } from '../src/infrastructure/bootstrap/system-bootstrap.js';
import type { InMemoryDatabase } from '../src/infrastructure/database/in-memory-store.js';
import {
  FOLDER_CONTEXT_INCLUDE,
  mapPrismaFolderToContext,
} from '../src/modules/folders/infrastructure/prisma-folder-scope.js';

export interface CutoverRemediationReport {
  realignedFolders: number;
  sanitizedSystemVaults: number;
  adoptedOrphanImages: number;
  adoptedOrphanTables: number;
  adoptedOrphanPdfs: number;
  deactivatedDevApiKeys: number;
  prunedStaleSubscriptions: number;
}

export interface RemediationOptions {
  nodeEnv: 'development' | 'production' | 'test';
  apiKeyPepper: string;
}

function hashApiKey(raw: string, pepper: string): string {
  return crypto.createHmac('sha256', pepper).update(raw).digest('hex');
}

export async function runInMemoryCutoverRemediation(
  db: InMemoryDatabase,
  opts: RemediationOptions
): Promise<CutoverRemediationReport> {
  const report: CutoverRemediationReport = {
    realignedFolders: 0,
    sanitizedSystemVaults: 0,
    adoptedOrphanImages: 0,
    adoptedOrphanTables: 0,
    adoptedOrphanPdfs: 0,
    deactivatedDevApiKeys: 0,
    prunedStaleSubscriptions: 0,
  };

  // 1. Alinear userId de subcarpetas al dueño raíz del árbol y sanear bóveda shared
  for (const folder of db.folders.values()) {
    const node = db.buildFolderNode(folder.id);
    if (!node) continue;

    if (FolderAccessPolicy.isInSystemVault(node)) {
      if (folder.isPrivate) {
        folder.isPrivate = false;
        report.sanitizedSystemVaults += 1;
      }
      for (const [mId, mem] of db.folderMembers) {
        if (mem.folderId === folder.id) {
          db.folderMembers.delete(mId);
          report.sanitizedSystemVaults += 1;
        }
      }
    }

    const rootOwnerId = FolderAccessPolicy.resolveRootOwnerId(node);
    if (folder.userId !== rootOwnerId) {
      folder.userId = rootOwnerId;
      report.realignedFolders += 1;
    }
  }

  // 2. Adoptar activos huérfanos (folderId: null) en carpeta General del ADMIN
  const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN');
  const ensureAdminGeneral = (type: 'IMAGE' | 'TABLE' | 'PDF'): string => {
    const existing = Array.from(db.folders.values()).find(
      (f) => f.userId === admin!.id && f.type === type && f.name === 'General' && f.parentId === null
    );
    if (existing) return existing.id;
    const id = crypto.randomUUID();
    db.folders.set(id, {
      id,
      name: 'General',
      type,
      color: null,
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId: admin!.id,
      createdAt: new Date(),
    });
    return id;
  };

  if (admin) {
    for (const img of db.images.values()) {
      if (img.folderId === null) {
        img.folderId = ensureAdminGeneral('IMAGE');
        report.adoptedOrphanImages += 1;
      }
    }
    for (const tbl of db.tables.values()) {
      if (tbl.folderId === null) {
        tbl.folderId = ensureAdminGeneral('TABLE');
        report.adoptedOrphanTables += 1;
      }
    }
    for (const pdf of db.pdfs.values()) {
      if (pdf.folderId === null) {
        pdf.folderId = ensureAdminGeneral('PDF');
        report.adoptedOrphanPdfs += 1;
      }
    }
  }

  // 3. Desactivar clave dev hardcodeada si corre en producción
  if (opts.nodeEnv === 'production') {
    const devHash = hashApiKey(DEV_TEST_API_KEY, opts.apiKeyPepper);
    for (const client of db.apiClients.values()) {
      if (client.keyHash === devHash && client.isActive) {
        client.isActive = false;
        report.deactivatedDevApiKeys += 1;
      }
    }
  }

  // 4. Podar FormSubscriptions de usuarios que perdieron acceso a la carpeta del formulario
  for (const [subId, sub] of db.formSubscriptions) {
    const user = db.users.get(sub.userId);
    const form = db.formDefinitions.get(sub.formId);
    const folderNode = form ? db.buildFolderNode(form.folderId) : null;
    if (
      !user ||
      !user.isActive ||
      !folderNode ||
      !FolderAccessPolicy.canRead(
        { kind: 'USER', id: user.id, username: user.username, role: user.role },
        folderNode
      )
    ) {
      db.formSubscriptions.delete(subId);
      report.prunedStaleSubscriptions += 1;
    }
  }

  return report;
}

export async function runPrismaCutoverRemediation(
  prisma: PrismaClient,
  opts: RemediationOptions
): Promise<CutoverRemediationReport> {
  const report: CutoverRemediationReport = {
    realignedFolders: 0,
    sanitizedSystemVaults: 0,
    adoptedOrphanImages: 0,
    adoptedOrphanTables: 0,
    adoptedOrphanPdfs: 0,
    deactivatedDevApiKeys: 0,
    prunedStaleSubscriptions: 0,
  };

  // 1. Carpetas: alinear dueños y sanear bóveda shared
  const allFolders = await prisma.folder.findMany({ include: FOLDER_CONTEXT_INCLUDE });
  for (const raw of allFolders) {
    const node = mapPrismaFolderToContext(raw);
    if (FolderAccessPolicy.isInSystemVault(node)) {
      if (raw.isPrivate) {
        await prisma.folder.update({ where: { id: raw.id }, data: { isPrivate: false } });
        report.sanitizedSystemVaults += 1;
      }
      const deletedShares = await prisma.folderMember.deleteMany({ where: { folderId: raw.id } });
      report.sanitizedSystemVaults += deletedShares.count;
    }

    const rootOwnerId = FolderAccessPolicy.resolveRootOwnerId(node);
    if (raw.userId !== rootOwnerId) {
      await prisma.folder.update({ where: { id: raw.id }, data: { userId: rootOwnerId } });
      report.realignedFolders += 1;
    }
  }

  // 2. Activos huérfanos folderId: null -> adoptar en carpetas General del ADMIN
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' } });
  if (admin) {
    const getOrCreateGeneral = async (type: 'IMAGE' | 'TABLE' | 'PDF'): Promise<string> => {
      const found = await prisma.folder.findFirst({
        where: { userId: admin.id, type, name: 'General', parentId: null },
      });
      if (found) return found.id;
      const created = await prisma.folder.create({
        data: { name: 'General', type, isPrivate: true, isSystem: false, userId: admin.id },
      });
      return created.id;
    };

    const orphanImgCount = await prisma.imageRegistry.count({ where: { folderId: null } });
    if (orphanImgCount > 0) {
      const fId = await getOrCreateGeneral('IMAGE');
      const res = await prisma.imageRegistry.updateMany({ where: { folderId: null }, data: { folderId: fId } });
      report.adoptedOrphanImages = res.count;
    }
    const orphanTblCount = await prisma.tableRegistry.count({ where: { folderId: null } });
    if (orphanTblCount > 0) {
      const fId = await getOrCreateGeneral('TABLE');
      const res = await prisma.tableRegistry.updateMany({ where: { folderId: null }, data: { folderId: fId } });
      report.adoptedOrphanTables = res.count;
    }
    const orphanPdfCount = await prisma.pdfRegistry.count({ where: { folderId: null } });
    if (orphanPdfCount > 0) {
      const fId = await getOrCreateGeneral('PDF');
      const res = await prisma.pdfRegistry.updateMany({ where: { folderId: null }, data: { folderId: fId } });
      report.adoptedOrphanPdfs = res.count;
    }
  }

  // 3. Desactivar API key dev en producción
  if (opts.nodeEnv === 'production') {
    const devHash = hashApiKey(DEV_TEST_API_KEY, opts.apiKeyPepper);
    const res = await prisma.apiClient.updateMany({
      where: { keyHash: devHash, isActive: true },
      data: { isActive: false },
    });
    report.deactivatedDevApiKeys = res.count;
  }

  // 4. Podar FormSubscriptions sin acceso vigente
  const subs = await prisma.formSubscription.findMany({
    include: {
      user: { select: { id: true, username: true, role: true, isActive: true } },
      form: { include: { folder: { include: FOLDER_CONTEXT_INCLUDE } } },
    },
  });
  for (const sub of subs) {
    const folderNode = sub.form?.folder ? mapPrismaFolderToContext(sub.form.folder) : null;
    const allowed =
      sub.user.isActive &&
      folderNode !== null &&
      FolderAccessPolicy.canRead(
        { kind: 'USER', id: sub.user.id, username: sub.user.username, role: sub.user.role },
        folderNode
      );
    if (!allowed) {
      await prisma.formSubscription.delete({ where: { id: sub.id } });
      report.prunedStaleSubscriptions += 1;
    }
  }

  return report;
}
