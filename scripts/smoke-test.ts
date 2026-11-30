import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateEnv } from '../src/core/config/env.js';
import { buildApp } from '../src/app.js';
import { createContainer } from '../src/infrastructure/container/create-container.js';

async function runSmoke(): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-smoke-'));
  try {
    const env = validateEnv({
      NODE_ENV: 'test',
      DB_DRIVER: 'memory',
      STORAGE_DIR: tmpDir,
      PORT: '8080',
    });
    const container = createContainer(env);
    await container.bootstrap();
    const app = await buildApp(container);
    await app.ready();

    const health = await app.inject({ method: 'GET', url: '/health' });
    if (health.statusCode !== 200) throw new Error(`/health failed: ${health.statusCode}`);

    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD },
    });
    if (login.statusCode !== 200) throw new Error(`/auth/login failed: ${login.statusCode}`);
    const token = login.json().token as string;

    const tree = await app.inject({
      method: 'GET',
      url: '/api/v1/folders/tree',
      headers: { authorization: `Bearer ${token}` },
    });
    if (tree.statusCode !== 200) throw new Error(`/folders/tree failed: ${tree.statusCode}`);

    console.log('Smoke test v2 OK (health=200, login=200, folders/tree=200)');
    await app.close();
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

runSmoke().catch((err) => {
  console.error('Smoke test falló:', err);
  process.exit(1);
});
