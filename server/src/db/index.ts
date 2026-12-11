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
const SCHEMA_ADVISORY_LOCK_ID = 8842101;

let dbInstance: DbAdapter | null = null;
let initPromise: Promise<DbAdapter> | null = null;

/**
 * Resolve PostgreSQL connection string supporting Supabase, Vercel Postgres, and standard DATABASE_URL.
 */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const candidates = [
    env.SUPABASE_DB_URL,
    env.DATABASE_URL,
    env.POSTGRES_URL,
    env.POSTGRES_PRISMA_URL,
    env.POSTGRES_URL_NON_POOLING,
  ];
  for (const c of candidates) {
    const trimmed = c?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

/**
 * Build node-postgres PoolConfig tailored for Supabase (Session & Transaction Pooler) and serverless runtimes.
 */
export function buildPgPoolConfig(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): pg.PoolConfig {
  let cleanUrl = connectionString;
  let hostname = '';
  let sslMode = '';

  try {
    const parsed = new URL(connectionString);
    hostname = parsed.hostname.toLowerCase();
    sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    // Strip sslmode query param so pg-connection-string does not override explicit ssl.rejectUnauthorized
    if (parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode');
      cleanUrl = parsed.toString();
    }
  } catch {
    // Keep raw connection string if URL parsing fails
  }

  const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  const isSupabaseOrRemoteTls =
    hostname.includes('supabase.') ||
    hostname.includes('neon.tech') ||
    env.PGSSL === 'true' ||
    (sslMode !== '' && sslMode !== 'disable') ||
    (!isLocalHost && Boolean(hostname));

  const useSsl = sslMode !== 'disable' && isSupabaseOrRemoteTls;

  return {
    connectionString: cleanUrl,
    max: Number(env.PG_POOL_MAX || (env.VERCEL ? 3 : 10)),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
    ...(useSsl
      ? {
          ssl: {
            rejectUnauthorized: env.PGSSL_REJECT_UNAUTHORIZED === 'true',
          },
        }
      : {}),
  };
}

function createPgAdapter(connectionString: string): DbAdapter {
  const pool = new pg.Pool(buildPgPoolConfig(connectionString));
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

function readSchemaSql(): string {
  const localSchema = path.resolve(__dirname, 'schema.sql');
  const schemaPath = fs.existsSync(localSchema)
    ? localSchema
    : path.resolve(process.cwd(), 'server/src/db/schema.sql');
  return fs.readFileSync(schemaPath, 'utf8');
}

async function ensureSchema(adapter: DbAdapter): Promise<void> {
  if (adapter.dialect === 'pglite') {
    await adapter.exec(readSchemaSql());
    return;
  }

  // Fast check avoids running DDL on every serverless cold start against Supabase
  const check = await adapter.query<{ tbl: string | null }>(
    "SELECT to_regclass('public.users')::text AS tbl",
  );
  if (check.rows[0]?.tbl) return;

  await adapter.query('SELECT pg_advisory_lock($1)', [SCHEMA_ADVISORY_LOCK_ID]);
  try {
    const recheck = await adapter.query<{ tbl: string | null }>(
      "SELECT to_regclass('public.users')::text AS tbl",
    );
    if (!recheck.rows[0]?.tbl) {
      await adapter.exec(readSchemaSql());
    }
  } finally {
    await adapter.query('SELECT pg_advisory_unlock($1)', [SCHEMA_ADVISORY_LOCK_ID]);
  }
}

export async function getDb(): Promise<DbAdapter> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const databaseUrl = resolveDatabaseUrl();
    const defaultDataDir = process.env.VERCEL
      ? '/tmp/invin-pgdata'
      : path.resolve(process.cwd(), 'data/pgdata');

    if (!databaseUrl && process.env.VERCEL) {
      console.warn(
        '[IMS] SUPABASE_DB_URL / DATABASE_URL not set on Vercel — falling back to ephemeral /tmp/invin-pgdata. Connect Supabase for persistent PostgreSQL.',
      );
    }

    const adapter = databaseUrl
      ? createPgAdapter(databaseUrl)
      : await createPgliteAdapter(process.env.PGLITE_DATA_DIR?.trim() || defaultDataDir);

    await ensureSchema(adapter);

    dbInstance = adapter;
    return adapter;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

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
  await adapter.exec(readSchemaSql());
  return adapter;
}
