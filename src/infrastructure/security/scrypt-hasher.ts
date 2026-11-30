import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { PasswordHasherPort } from '../../core/ports/security.ports.js';

const scryptAsync = promisify(crypto.scrypt);

export class ScryptPasswordHasher implements PasswordHasherPort {
  public async hash(password: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    return `${salt}:${derived.toString('hex')}`;
  }

  public async verify(password: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split(':');
    if (parts.length !== 2) return false;
    const [salt, keyHex] = parts;
    if (!salt || !keyHex || keyHex.length % 2 !== 0) return false;

    let keyBuffer: Buffer;
    try {
      keyBuffer = Buffer.from(keyHex, 'hex');
    } catch {
      return false;
    }

    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    if (keyBuffer.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derived);
  }
}
