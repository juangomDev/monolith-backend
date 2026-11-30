import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isValidUuid } from '../../src/core/domain/validation/uuid.js';
import { sanitizeFormulaCell } from '../../src/core/domain/validation/formula-sanitizer.js';
import { assertSafeExternalUrlSyntax, isPrivateOrReservedIp } from '../../src/core/domain/validation/ssrf-policy.js';
import { generateShortCode } from '../../src/core/domain/validation/shortcode.js';

describe('Core Validation: UUID, Sanitización Anti-Fórmulas, SSRF y Shortcode', () => {
  it('isValidUuid valida estrictamente UUID v1-v5', () => {
    assert.strictEqual(isValidUuid('11111111-2222-4333-8444-555555555555'), true);
    assert.strictEqual(isValidUuid('not-a-uuid'), false);
    assert.strictEqual(isValidUuid('ruralidad-solicitud'), false);
  });

  it('sanitizeFormulaCell neutraliza fórmulas peligrosas pero preserva números negativos válidos', () => {
    assert.strictEqual(sanitizeFormulaCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.strictEqual(sanitizeFormulaCell('+cmd|calc'), "'+cmd|calc");
    assert.strictEqual(sanitizeFormulaCell('@SUM(1,2)'), "'@SUM(1,2)");
    assert.strictEqual(sanitizeFormulaCell('  =1+1'), "'  =1+1");
    assert.strictEqual(sanitizeFormulaCell('-cmd|calc'), "'-cmd|calc");
    assert.strictEqual(sanitizeFormulaCell('\t=1+1'), "'\t=1+1");

    // Números negativos válidos NO se corrompen
    assert.strictEqual(sanitizeFormulaCell('-42'), '-42');
    assert.strictEqual(sanitizeFormulaCell('-150.75'), '-150.75');
    assert.strictEqual(sanitizeFormulaCell(-150.75), -150.75);
    assert.strictEqual(sanitizeFormulaCell('Caracas'), 'Caracas');
  });

  it('SSRF policy bloquea esquemas no HTTP(S), localhost e IPs privadas/metadata', () => {
    assert.throws(() => assertSafeExternalUrlSyntax('file:///etc/passwd'), /http/i);
    assert.throws(() => assertSafeExternalUrlSyntax('ftp://example.com/a'), /http/i);
    assert.throws(() => assertSafeExternalUrlSyntax('http://localhost:8080/hook'), /bloquead|privad|local/i);
    assert.throws(() => assertSafeExternalUrlSyntax('http://127.0.0.1/admin'), /bloquead|privad|local/i);
    assert.throws(() => assertSafeExternalUrlSyntax('http://169.254.169.254/latest/meta-data'), /bloquead|privad|local/i);

    assert.strictEqual(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.strictEqual(isPrivateOrReservedIp('10.0.0.5'), true);
    assert.strictEqual(isPrivateOrReservedIp('172.16.5.1'), true);
    assert.strictEqual(isPrivateOrReservedIp('192.168.1.10'), true);
    assert.strictEqual(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.strictEqual(isPrivateOrReservedIp('::1'), true);
    assert.strictEqual(isPrivateOrReservedIp('fc00::1'), true);
    assert.strictEqual(isPrivateOrReservedIp('8.8.8.8'), false);
    assert.strictEqual(isPrivateOrReservedIp('1.1.1.1'), false);

    const parsed = assertSafeExternalUrlSyntax('https://api.ejemplo.org/webhooks/pdf');
    assert.strictEqual(parsed.hostname, 'api.ejemplo.org');
  });

  it('generateShortCode genera 10 caracteres Base58 sin 0, O, I, l', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const code = generateShortCode();
      assert.strictEqual(code.length, 10);
      assert.match(code, /^[1-9A-HJ-NP-Za-km-z]{10}$/);
      seen.add(code);
    }
    assert.strictEqual(seen.size, 50);
  });
});
