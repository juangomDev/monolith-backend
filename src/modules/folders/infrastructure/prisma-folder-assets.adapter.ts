import type { PrismaClient } from '@prisma/client';
import type { FolderAssetsPort, MovableAssetRef } from '../domain/folders.ports.js';

export class PrismaFolderAssetsAdapter implements FolderAssetsPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async findImageRef(id: string): Promise<MovableAssetRef | null> {
    return this.prisma.imageRegistry.findUnique({
      where: { id },
      select: { id: true, folderId: true, shortCode: true },
    });
  }

  public async moveImage(id: string, folderId: string): Promise<Record<string, unknown>> {
    return (await this.prisma.imageRegistry.update({
      where: { id },
      data: { folderId },
    })) as unknown as Record<string, unknown>;
  }

  public async findTableRef(id: string): Promise<MovableAssetRef | null> {
    return this.prisma.tableRegistry.findUnique({
      where: { id },
      select: { id: true, folderId: true, shortCode: true },
    });
  }

  public async moveTable(id: string, folderId: string): Promise<Record<string, unknown>> {
    return (await this.prisma.tableRegistry.update({
      where: { id },
      data: { folderId },
    })) as unknown as Record<string, unknown>;
  }

  public async findPdfRef(id: string): Promise<MovableAssetRef | null> {
    return this.prisma.pdfRegistry.findUnique({
      where: { id },
      select: { id: true, folderId: true, shortCode: true },
    });
  }

  public async movePdf(id: string, folderId: string): Promise<Record<string, unknown>> {
    return (await this.prisma.pdfRegistry.update({
      where: { id },
      data: { folderId },
    })) as unknown as Record<string, unknown>;
  }
}
