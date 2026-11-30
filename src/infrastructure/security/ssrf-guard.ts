import { lookup as dnsLookup } from 'node:dns/promises';
import { AppError } from '../../core/domain/errors/app-error.js';
import {
  assertSafeExternalUrlSyntax,
  isPrivateOrReservedIp,
} from '../../core/domain/validation/ssrf-policy.js';
import type { SsrfGuardPort } from '../../core/ports/security.ports.js';

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: DnsLookupFn = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

export class DnsSsrfGuard implements SsrfGuardPort {
  constructor(private readonly lookupFn: DnsLookupFn = defaultLookup) {}

  public async assertSafeUrl(rawUrl: string): Promise<URL> {
    const parsed = assertSafeExternalUrlSyntax(rawUrl);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');

    let records: Array<{ address: string; family: number }>;
    try {
      records = await this.lookupFn(hostname);
    } catch {
      throw AppError.badRequest(
        'No se pudo resolver el dominio de la URL externa.',
        'SSRF_DNS_RESOLUTION_FAILED'
      );
    }

    if (!records || records.length === 0) {
      throw AppError.badRequest(
        'El dominio de la URL externa no devolvió direcciones IP válidas.',
        'SSRF_DNS_EMPTY'
      );
    }

    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        throw AppError.badRequest(
          'Destino bloqueado: el dominio resuelve a una IP privada o reservada.',
          'SSRF_IP_BLOCKED'
        );
      }
    }

    return parsed;
  }
}
