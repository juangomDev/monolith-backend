import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateEnv } from '../src/core/config/env.js';
import { buildApp } from '../src/app.js';
import { createContainer } from '../src/infrastructure/container/create-container.js';

async function exportOpenApi(): Promise<void> {
  const tmpStorage = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-openapi-'));
  try {
    const env = validateEnv({
      NODE_ENV: 'test',
      DB_DRIVER: 'memory',
      PORT: process.env.PORT || '8080',
      PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL || 'http://localhost:8080',
      STORAGE_DIR: tmpStorage,
    });

    const container = createContainer(env);
    const app = await buildApp(container);
    await app.ready();

    const spec = app.swagger();
    const outPath = path.resolve(process.cwd(), 'openapi.json');
    await fs.writeFile(outPath, JSON.stringify(spec, null, 2) + '\n', 'utf8');

    const pathCount = Object.keys((spec as { paths?: Record<string, unknown> }).paths ?? {}).length;
    console.log(`openapi.json generado exitosamente (${pathCount} paths) -> ${outPath}`);

    await app.close();
  } finally {
    await fs.rm(tmpStorage, { recursive: true, force: true });
  }
}

exportOpenApi().catch((err) => {
  console.error('Error exportando OpenAPI:', err);
  process.exit(1);
});
