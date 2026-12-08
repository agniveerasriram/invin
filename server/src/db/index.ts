import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export interface QueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

export interface DbAdapter extends DbClient {
  exec(sql: string): Promise<void>;
  transaction<R>(fn: (tx: DbClient) => Promise<R>): Promise<R>;
  close(): Promise<void>;
  dialect: 'pg' | 'pglite';
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let dbInstance: DbAdapter | null = null;
let initPromise: Promise<DbAdapter> | null = null;

function createPgAdapter(connectionString: string): DbAdapter {
  const pool = new pg.Pool({ connectionString });
  return {
    dialect: 'pg',
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      params?: unknown[],
    ): Promise<QueryResult<T>> {
      const res = await pool.query<T>(text, params);
      return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    async transaction<R>(fn: (tx: DbClient) => Promise<R>): Promise<R> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx: DbClient = {
          async query<T extends Record<string, unknown> = Record<string, unknown>>(
            text: string,
            params?: unknown[],
          ) {
            const res = await client.query<T>(text, params);
            return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
          },
        };
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

async function createPgliteAdapter(dataDir: string): Promise<DbAdapter> {
  if (dataDir !== 'memory://') {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const pglite = new PGlite(dataDir);
  return {
    dialect: 'pglite',
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      params?: unknown[],
    ): Promise<QueryResult<T>> {
      const res = await pglite.query<T>(text, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    async exec(sql: string): Promise<void> {
      await pglite.exec(sql);
    },
    async transaction<R>(fn: (tx: DbClient) => Promise<R>): Promise<R> {
      return pglite.transaction(async (tx) => {
        const wrapped: DbClient = {
          async query<T extends Record<string, unknown> = Record<string, unknown>>(
            text: string,
            params?: unknown[],
          ) {
            const res = await tx.query<T>(text, params);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          },
        };
        return fn(wrapped);
      });
    },
    async close(): Promise<void> {
      await pglite.close();
    },
  };
}

export async function getDb(): Promise<DbAdapter> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    const defaultDataDir = process.env.VERCEL
      ? '/tmp/invin-pgdata'
      : path.resolve(process.cwd(), 'data/pgdata');

    if (!databaseUrl && process.env.VERCEL) {
      console.warn(
        '[IMS] DATABASE_URL not set on Vercel — falling back to ephemeral /tmp/invin-pgdata. Set DATABASE_URL for persistent PostgreSQL.',
      );
    }

    const adapter = databaseUrl
      ? createPgAdapter(databaseUrl)
      : await createPgliteAdapter(process.env.PGLITE_DATA_DIR?.trim() || defaultDataDir);

    const localSchema = path.resolve(__dirname, 'schema.sql');
    const schemaPath = fs.existsSync(localSchema)
      ? localSchema
      : path.resolve(process.cwd(), 'server/src/db/schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await adapter.exec(schemaSql);

    dbInstance = adapter;
    return adapter;
  })();

  return initPromise;
}

export async function resetDbForTests(adapter: DbAdapter): Promise<void> {
  if (dbInstance && dbInstance !== adapter) {
    await dbInstance.close();
  }
  dbInstance = adapter;
  initPromise = Promise.resolve(adapter);
}

export async function createInMemoryTestDb(): Promise<DbAdapter> {
  const adapter = await createPgliteAdapter('memory://');
  const localSchema = path.resolve(__dirname, 'schema.sql');
  const schemaPath = fs.existsSync(localSchema)
    ? localSchema
    : path.resolve(process.cwd(), 'server/src/db/schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  await adapter.exec(schemaSql);
  return adapter;
}
