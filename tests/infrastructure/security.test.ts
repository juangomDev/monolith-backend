import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import {
  validateImageBuffer,
  validatePdfBuffer,
  validateTableBuffer,
} from '../../src/infrastructure/security/file-guard.js';
import { DnsSsrfGuard } from '../../src/infrastructure/security/ssrf-guard.js';

// Real minimal 1x1 PNG header bytes
const REAL_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('Infrastructure Security: Hasher, JWT, FileGuard (sin fake-png) y SSRF Guard', () => {
  it('ScryptPasswordHasher genera formato compatible salt:hex y verifica correctamente', async () => {
    const hasher = new ScryptPasswordHasher();
    const hash = await hasher.hash('MiClaveSegura!2026');

    assert.match(hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
    assert.strictEqual(await hasher.verify('MiClaveSegura!2026', hash), true);
    assert.strictEqual(await hasher.verify('OtraClave', hash), false);
    assert.strictEqual(await hasher.verify('x', 'formato-corrupto'), false);
  });

  it('JwtTokenService separa estrictamente tokens access y refresh', () => {
    const jwt = new JwtTokenService({
      secret: 'test_super_secret_key_that_is_at_least_32_characters',
      accessExpiresIn: '15m',
      refreshExpiresIn: '7d',
      pepper: 'test_pepper_at_least_16_chars',
    });

    const access = jwt.signAccessToken({
      sub: 'u-1',
      username: 'admin',
      role: 'ADMIN',
      tokenVersion: 2,
    });
    const refresh = jwt.signRefreshToken({
      sub: 'u-1',
      tokenVersion: 2,
      familyId: 'fam-1',
      jti: 'jti-1',
    });

    const verifiedAccess = jwt.verifyAccessToken(access);
    assert.strictEqual(verifiedAccess.sub, 'u-1');
    assert.strictEqual(verifiedAccess.type, 'access');
    assert.strictEqual(verifiedAccess.tokenVersion, 2);

    const verifiedRefresh = jwt.verifyRefreshToken(refresh);
    assert.strictEqual(verifiedRefresh.familyId, 'fam-1');
    assert.strictEqual(verifiedRefresh.type, 'refresh');

    // S-04: Refresh token NUNCA debe aceptarse como access token y viceversa
    assert.throws(() => jwt.verifyAccessToken(refresh), /inválido|access|tipo/i);
    assert.throws(() => jwt.verifyRefreshToken(access), /inválido|refresh|tipo/i);
  });

  it('FileGuard rechaza el backdoor fake-png, inspecciona SVG completo y valida PNG/PDF/CSV reales', async () => {
    // S-03: fake-png DEBE ser rechazado
    await assert.rejects(
      () => validateImageBuffer(Buffer.from('fake-png-content-bypass')),
      (err: any) => err.status === 415
    );

    // PNG real válido
    const png = await validateImageBuffer(REAL_PNG_BUFFER);
    assert.strictEqual(png.mime, 'image/png');
    assert.strictEqual(png.ext, 'png');

    // SVG limpio válido
    const cleanSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>');
    const svg = await validateImageBuffer(cleanSvg);
    assert.strictEqual(svg.mime, 'image/svg+xml');
    assert.strictEqual(svg.ext, 'svg');

    // S-03: XSS colocado DESPUÉS de los primeros 2048 bytes en SVG DEBE ser rechazado
    const padding = '<!-- ' + 'a'.repeat(2500) + ' -->';
    const xssSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg">${padding}<script>alert(1)</script></svg>`
    );
    await assert.rejects(() => validateImageBuffer(xssSvg), (err: any) => err.status === 400);

    // PDF válido y PDF con /JavaScript rechazado
    await assert.doesNotReject(() => validatePdfBuffer(Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj')));
    await assert.rejects(
      () => validatePdfBuffer(Buffer.from('%PDF-1.7\n/JavaScript (app.alert(1))')),
      (err: any) => err.status === 400
    );

    // Tabla CSV válida y rechazo de PHP disfrazado
    await assert.doesNotReject(() => validateTableBuffer(Buffer.from('id,nombre\n1,Ana\n'), '.csv'));
    await assert.rejects(
      () => validateTableBuffer(Buffer.from('<?php system($_GET["c"]); ?>'), '.csv'),
      (err: any) => err.status === 415
    );
  });

  it('DnsSsrfGuard bloquea dominios que resuelven a IPs privadas/metadata y permite IPs públicas', async () => {
    const privateGuard = new DnsSsrfGuard(async () => [{ address: '169.254.169.254', family: 4 }]);
    await assert.rejects(
      () => privateGuard.assertSafeUrl('https://evil.example.com/hook'),
      (err: any) => err.status === 400 && err.code === 'SSRF_IP_BLOCKED'
    );

    const publicGuard = new DnsSsrfGuard(async () => [{ address: '93.184.216.34', family: 4 }]);
    const ok = await publicGuard.assertSafeUrl('https://webhook.example.org/events');
    assert.strictEqual(ok.hostname, 'webhook.example.org');
  });
});
