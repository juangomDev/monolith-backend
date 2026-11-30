process.env.NODE_ENV = process.env.NODE_ENV || 'development';
process.env.DB_DRIVER = 'memory';
process.env.STORAGE_DIR = process.env.STORAGE_DIR || './storage-local-dev';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'info';

await import('../src/main.js');
