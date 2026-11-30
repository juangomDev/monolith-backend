import { loadEnv } from '../src/core/config/env.js';
import { runSystemBootstrap } from '../src/infrastructure/bootstrap/system-bootstrap.js';
import { createPrismaClient } from '../src/infrastructure/database/prisma-client.js';
import { ScryptPasswordHasher } from '../src/infrastructure/security/scrypt-hasher.js';

async function main(): Promise<void> {
  const env = loadEnv();
  if (env.DB_DRIVER !== 'prisma') {
    throw new Error('prisma/seed.ts solo aplica cuando DB_DRIVER=prisma.');
  }

  const prisma = createPrismaClient(env);
  try {
    await runSystemBootstrap({
      prisma,
      env,
      passwordHasher: new ScryptPasswordHasher(),
    });
    console.log('Seed inicial completado de forma idempotente.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Error ejecutando seed:', err);
  process.exit(1);
});
