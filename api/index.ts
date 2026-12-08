import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server/src/app.js';
import { getDb } from '../server/src/db/index.js';
import { seedIfEmpty } from '../server/src/db/seed.js';

const app = createApp();
let readyPromise: Promise<void> | null = null;

async function ensureInitialized(): Promise<void> {
  if (!readyPromise) {
    readyPromise = (async () => {
      const db = await getDb();
      await seedIfEmpty(db);
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  await ensureInitialized();
  return app(req as never, res as never);
}
