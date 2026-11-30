import sharp from 'sharp';
import { validateImageBuffer } from '../../../infrastructure/security/file-guard.js';
import type { ImageProcessorPort } from '../domain/image.entity.js';

export class SharpImageProcessor implements ImageProcessorPort {
  public async validate(buffer: Buffer): Promise<{ mime: string; ext: string }> {
    return validateImageBuffer(buffer);
  }
  public async extractDimensions(
    buffer: Buffer,
    mimeType: string
  ): Promise<{ width: number | null; height: number | null }> {
    if (mimeType === 'image/svg+xml') {
      return { width: null, height: null };
    }
    try {
      const meta = await sharp(buffer).metadata();
      return { width: meta.width ?? null, height: meta.height ?? null };
    } catch {
      return { width: null, height: null };
    }
  }

  public async createWebpThumbnail(buffer: Buffer, mimeType: string): Promise<Buffer | null> {
    if (mimeType === 'image/svg+xml') {
      return null;
    }
    try {
      return await sharp(buffer)
        .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
    } catch {
      return null;
    }
  }
}
