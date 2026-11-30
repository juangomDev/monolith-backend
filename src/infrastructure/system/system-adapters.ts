import crypto from 'node:crypto';
import { generateShortCode } from '../../core/domain/validation/shortcode.js';
import type { ClockPort, IdGeneratorPort } from '../../core/ports/system.ports.js';

export class SystemClock implements ClockPort {
  public now(): Date {
    return new Date();
  }
}

export class CryptoIdGenerator implements IdGeneratorPort {
  public uuid(): string {
    return crypto.randomUUID();
  }

  public shortCode(): string {
    return generateShortCode();
  }
}
