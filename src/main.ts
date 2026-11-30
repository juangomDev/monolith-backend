import { loadEnv } from './core/config/env.js';
import { buildApp } from './app.js';
import { createContainer } from './infrastructure/container/create-container.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const container = createContainer(env);
  await container.bootstrap();

  const app = await buildApp(container);

  const shutdown = async (signal: string) => {
    container.logger.info({ signal }, 'Iniciando apagado ordenado del servidor...');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      container.logger.error({ err }, 'Error durante el apagado');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });
  container.logger.info(
    {
      port: env.PORT,
      host: env.HOST,
      driver: env.DB_DRIVER,
      storageDir: env.STORAGE_DIR,
      nodeEnv: env.NODE_ENV,
    },
    env.DB_DRIVER === 'memory'
      ? 'Servidor iniciado en modo efímero SIN base de datos (DB_DRIVER=memory)'
      : 'Servidor Monolith Backend v2 iniciado'
  );
}

start().catch((err) => {
  console.error('Error fatal iniciando monolith-backend:', err);
  process.exit(1);
});
