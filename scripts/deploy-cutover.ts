import { execFileSync } from 'node:child_process';
import { loadEnv } from '../src/core/config/env.js';
import { runSystemBootstrap } from '../src/infrastructure/bootstrap/system-bootstrap.js';
import { createPrismaClient } from '../src/infrastructure/database/prisma-client.js';
import { ScryptPasswordHasher } from '../src/infrastructure/security/scrypt-hasher.js';
import { runPrismaCutoverRemediation } from './cutover-remediation.js';

const BASELINE_MIGRATION = '20261129000001_v1_baseline';

function runPrismaCli(args: string[]): void {
  const bin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  execFileSync(bin, ['prisma', ...args], { stdio: 'inherit', env: process.env });
}

async function main(): Promise<void> {
  const env = loadEnv();
  if (env.DB_DRIVER !== 'prisma') {
    throw new Error('deploy-cutover requiere DB_DRIVER=prisma y DATABASE_URL.');
  }

  const prisma = createPrismaClient(env);
  try {
    // 1. Auto-baseline seguro anti-P3005 para BD viva de v1 sin _prisma_migrations
    const tables = await prisma.$queryRaw<Array<{ has_users: boolean; has_migrations: boolean }>>`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users') AS has_users,
        EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_prisma_migrations') AS has_migrations
    `;
    const state = tables[0];
    if (state?.has_users && !state.has_migrations) {
      console.log(`[cutover] BD v1 existente detectada sin historial Prisma -> marcando baseline ${BASELINE_MIGRATION}...`);
      runPrismaCli(['migrate', 'resolve', '--applied', BASELINE_MIGRATION]);
    }
  } finally {
    await prisma.$disconnect();
  }

  // 2. Aplicar migraciones pendientes (ej. 20261129000002_add_refresh_tokens)
  console.log('[cutover] Ejecutando prisma migrate deploy...');
  runPrismaCli(['migrate', 'deploy']);

  // 3. Bootstrap idempotente y saneamiento de datos v1 -> v2
  const prismaAfter = createPrismaClient(env);
  try {
    await runSystemBootstrap({
      prisma: prismaAfter,
      env,
      passwordHasher: new ScryptPasswordHasher(),
    });

    const report = await runPrismaCutoverRemediation(prismaAfter, {
      nodeEnv: env.NODE_ENV,
      apiKeyPepper: env.API_KEY_PEPPER,
    });

    console.log('[cutover] Saneamiento v1 -> v2 completado exitosamente:', JSON.stringify(report));
  } finally {
    await prismaAfter.$disconnect();
  }
}

main().catch((err) => {
  console.error('[cutover] Error crítico en cutover:', err);
  process.exit(1);
});
