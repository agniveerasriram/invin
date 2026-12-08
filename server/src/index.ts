import 'dotenv/config';
import { createApp } from './app.js';
import { getDb } from './db/index.js';
import { seedIfEmpty } from './db/seed.js';

const PORT = Number(process.env.PORT || 4000);

async function bootstrap() {
  const db = await getDb();
  const seeded = await seedIfEmpty(db);
  if (seeded) {
    console.log('[IMS] Initialized PostgreSQL schema and seeded sample data.');
  } else {
    console.log(`[IMS] Connected to PostgreSQL (${db.dialect}).`);
  }

  const app = createApp();
  app.listen(PORT, () => {
    console.log(`[IMS] API listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[IMS] Fatal startup failure:', err);
  process.exit(1);
});
