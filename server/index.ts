import express from 'express';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasOpenRouterApiKey, loadEnv } from './env.js';
import { QueueManager } from './queue/worker.js';
import { createConfigRouter } from './routes/config.js';
import { createEventsRouter } from './routes/events.js';
import { createHymnsRouter } from './routes/hymns.js';
import { isR2Enabled } from './storage/r2.js';
import { ensureWorkspaceDirs } from './store.js';
import { getAppVersionInfo } from './version.js';

loadEnv();

export async function createApp() {
  await ensureWorkspaceDirs();
  const queue = new QueueManager();
  await queue.init();

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    const versionInfo = getAppVersionInfo();
    res.json({
      ok: true,
      service: 'elm-mezmur-sync-studio',
      version: versionInfo.version,
      commit: versionInfo.commit,
      node: process.version,
      hasApiKey: Boolean(process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY),
      hasOpenRouterKey: hasOpenRouterApiKey(),
      storage: isR2Enabled() ? 'r2' : 'local',
    });
  });

  app.use('/api/events', createEventsRouter(queue));
  app.use('/api/config', createConfigRouter(queue));
  app.use('/api/hymns', createHymnsRouter(queue));

  const clientDist = path.resolve(process.cwd(), 'dist/client');
  if (fsSync.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return { app, queue };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '0.0.0.0';
  createApp()
    .then(({ app }) => {
      app.listen(port, host, () => {
        console.log(`ELM Mezmur Sync Studio API listening on http://${host}:${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
