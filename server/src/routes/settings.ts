import { Router } from 'express';
import { z } from 'zod';
import { ROLES, type Role } from '../../../shared/rbac.js';
import { getDb } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';
import { hashPassword } from '../utils/crypto.js';

export const settingsRouter = Router();
settingsRouter.use(authenticate);

// Users & Roles Management (ADMIN ONLY)
settingsRouter.get('/users', requirePermission('settings:users_roles'), async (_req, res, next) => {
  try {
    const db = await getDb();
    const result = await db.query(
      `SELECT id, email, name, role, is_active, sso_provider, created_at, updated_at
       FROM users ORDER BY id ASC`,
    );
    res.json({ users: result.rows, roles: ROLES });
  } catch (err) {
    next(err);
  }
});

const createUserSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().min(2).max(120),
  password: z.string().min(8),
  role: z.enum(['ADMIN', 'MANAGER', 'STAFF', 'AUDITOR']),
});

settingsRouter.post('/users', requirePermission('settings:users_roles'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user payload', issues: parsed.error.issues });
      return;
    }

    const db = await getDb();
    const exists = await db.query('SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)', [
      parsed.data.email.trim(),
    ]);
    if (exists.rows.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const user = await db.transaction(async (tx) => {
      const r = await tx.query<{
        id: number;
        email: string;
        name: string;
        role: Role;
        is_active: boolean;
      }>(
        `INSERT INTO users (email, name, password_hash, role, is_active)
         VALUES ($1, $2, $3, $4, TRUE)
         RETURNING id, email, name, role, is_active, created_at`,
        [
          parsed.data.email.trim().toLowerCase(),
          parsed.data.name,
          hashPassword(parsed.data.password),
          parsed.data.role,
        ],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: r.rows[0].id,
        details: { email: r.rows[0].email, role: r.rows[0].role },
      });
      return r.rows[0];
    });

    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(['ADMIN', 'MANAGER', 'STAFF', 'AUDITOR']).optional(),
  is_active: z.boolean().optional(),
});

settingsRouter.patch('/users/:id', requirePermission('settings:users_roles'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = updateUserSchema.safeParse(req.body);
    if (!Number.isFinite(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid user update payload' });
      return;
    }

    if (id === req.user!.id && parsed.data.is_active === false) {
      res.status(400).json({ error: 'You cannot deactivate your own active Admin session.' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE users SET
           name = COALESCE($1, name),
           role = COALESCE($2, role),
           is_active = COALESCE($3, is_active),
           updated_at = NOW()
         WHERE id = $4
         RETURNING id, email, name, role, is_active, sso_provider, created_at, updated_at`,
        [parsed.data.name ?? null, parsed.data.role ?? null, parsed.data.is_active ?? null, id],
      );
      if (!r.rows[0]) return null;
      await recordAudit(tx, {
        user: req.user!,
        action: 'USER_UPDATED',
        entityType: 'user',
        entityId: id,
        details: parsed.data as Record<string, unknown>,
      });
      return r.rows[0];
    });

    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

// Billing (ADMIN ONLY)
settingsRouter.get('/billing', requirePermission('settings:billing'), async (_req, res, next) => {
  try {
    const db = await getDb();
    const r = await db.query<{ value: unknown }>(
      "SELECT value FROM system_settings WHERE key = 'billing'",
    );
    res.json({ billing: r.rows[0]?.value ?? {} });
  } catch (err) {
    next(err);
  }
});

// Preferences (Read allowed for authenticated users for UOMs; Write requires settings:preferences)
settingsRouter.get('/preferences', async (_req, res, next) => {
  try {
    const db = await getDb();
    const r = await db.query<{ value: unknown }>(
      "SELECT value FROM system_settings WHERE key = 'preferences'",
    );
    res.json({ preferences: r.rows[0]?.value ?? {} });
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch(
  '/preferences',
  requirePermission('settings:preferences'),
  async (req, res, next) => {
    try {
      const schema = z.object({
        companyName: z.string().min(1).max(160),
        currency: z.string().min(3).max(5),
        valuationMethod: z.enum(['FIFO', 'LIFO', 'WAC']),
        defaultLowStockThreshold: z.number().int().min(0),
        autoReorderAlerts: z.boolean(),
        taxRatePercent: z.number().min(0).max(50),
        unitsOfMeasure: z.array(z.string().trim().min(1)).min(1),
        onboardingStatus: z.enum(['PENDING', 'COMPLETED', 'SKIPPED']).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid preferences payload', issues: parsed.error.issues });
        return;
      }

      const db = await getDb();
      await db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO system_settings (key, value, updated_at)
           VALUES ('preferences', $1::jsonb, NOW())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
          [JSON.stringify(parsed.data)],
        );
        await recordAudit(tx, {
          user: req.user!,
          action: 'SETTINGS_PREFERENCES_UPDATED',
          entityType: 'settings',
          entityId: 'preferences',
          details: parsed.data,
        });
      });
      res.json({ preferences: parsed.data });
    } catch (err) {
      next(err);
    }
  },
);

// Quick Company Naming / Onboarding Setup (Save custom company name, Skip, or Access Existing)
settingsRouter.post(
  '/company-setup',
  requirePermission('settings:preferences'),
  async (req, res, next) => {
    try {
      const schema = z.object({
        action: z.enum(['CREATE_OR_RENAME', 'SKIP', 'ACCESS_EXISTING']),
        companyName: z.string().trim().min(2).max(160).optional(),
        currency: z.string().trim().min(3).max(5).optional(),
        warehouseName: z.string().trim().min(2).max(120).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid company setup payload', issues: parsed.error.issues });
        return;
      }

      const db = await getDb();
      const updated = await db.transaction(async (tx) => {
        const curRes = await tx.query<{ value: Record<string, unknown> }>(
          "SELECT value FROM system_settings WHERE key = 'preferences'",
        );
        const cur = curRes.rows[0]?.value ?? {
          companyName: 'Invin Enterprise Logistics',
          currency: 'USD',
          valuationMethod: 'WAC',
          defaultLowStockThreshold: 15,
          autoReorderAlerts: true,
          taxRatePercent: 8.25,
          unitsOfMeasure: ['EA', 'BOX', 'PACK', 'BUNDLE', 'ROLL', 'CASE', 'PALLET', 'KG', 'L'],
        };

        const nextPrefs = { ...cur };
        if (parsed.data.action === 'CREATE_OR_RENAME') {
          if (!parsed.data.companyName) {
            const err = new Error('Company name is required.') as Error & { status?: number };
            err.status = 400;
            throw err;
          }
          nextPrefs.companyName = parsed.data.companyName;
          if (parsed.data.currency) nextPrefs.currency = parsed.data.currency.toUpperCase();
          nextPrefs.onboardingStatus = 'COMPLETED';

          if (parsed.data.warehouseName) {
            const codeBase = parsed.data.warehouseName
              .replace(/[^a-zA-Z0-9]/g, '')
              .toUpperCase()
              .slice(0, 4) || 'MAIN';
            const code = `WH-${codeBase}-${String(Date.now()).slice(-3)}`;
            const whRes = await tx.query<{ id: number }>(
              `INSERT INTO warehouses (name, code, address, bin_code, capacity_units, is_active)
               VALUES ($1, $2, 'Primary Company Facility', 'A1-R01-S1-B01', 20000, TRUE)
               ON CONFLICT DO NOTHING
               RETURNING id`,
              [parsed.data.warehouseName, code],
            );
            if (whRes.rows[0]) {
              await tx.query(
                `INSERT INTO warehouse_bins (warehouse_id, bin_code, aisle, rack, shelf, bin, capacity, is_active)
                 VALUES ($1, 'A1-R01-S1-B01', 'A1', 'R01', 'S1', 'B01', 1000, TRUE)`,
                [whRes.rows[0].id],
              );
            }
          }
        } else if (parsed.data.action === 'SKIP') {
          nextPrefs.onboardingStatus = 'SKIPPED';
        } else {
          nextPrefs.onboardingStatus = 'COMPLETED';
        }

        await tx.query(
          `INSERT INTO system_settings (key, value, updated_at)
           VALUES ('preferences', $1::jsonb, NOW())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
          [JSON.stringify(nextPrefs)],
        );

        await recordAudit(tx, {
          user: req.user!,
          action: `COMPANY_SETUP_${parsed.data.action}`,
          entityType: 'settings',
          entityId: 'preferences',
          details: { companyName: nextPrefs.companyName, action: parsed.data.action },
        });

        return nextPrefs;
      });

      res.json({ preferences: updated });
    } catch (err) {
      const customErr = err as Error & { status?: number };
      if (customErr.status === 400) {
        res.status(400).json({ error: customErr.message });
        return;
      }
      next(err);
    }
  },
);

// Integrations
settingsRouter.get(
  '/integrations',
  requirePermission('settings:integrations'),
  async (_req, res, next) => {
    try {
      const db = await getDb();
      const r = await db.query<{ value: unknown }>(
        "SELECT value FROM system_settings WHERE key = 'integrations'",
      );
      res.json({ integrations: r.rows[0]?.value ?? [] });
    } catch (err) {
      next(err);
    }
  },
);

settingsRouter.patch(
  '/integrations/:id',
  requirePermission('settings:integrations'),
  async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const schema = z.object({
        status: z.enum(['CONNECTED', 'DISCONNECTED']),
        autoSyncInventory: z.boolean(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid integration update payload' });
        return;
      }

      const db = await getDb();
      const updated = await db.transaction(async (tx) => {
        const cur = await tx.query<{ value: Array<Record<string, unknown>> }>(
          "SELECT value FROM system_settings WHERE key = 'integrations'",
        );
        const list = cur.rows[0]?.value ?? [];
        const nextList = list.map((item) =>
          item.id === id
            ? {
                ...item,
                status: parsed.data.status,
                autoSyncInventory: parsed.data.autoSyncInventory,
                lastSync: parsed.data.status === 'CONNECTED' ? new Date().toISOString() : item.lastSync,
              }
            : item,
        );
        await tx.query(
          `UPDATE system_settings SET value = $1::jsonb, updated_at = NOW() WHERE key = 'integrations'`,
          [JSON.stringify(nextList)],
        );
        await recordAudit(tx, {
          user: req.user!,
          action: 'INTEGRATION_UPDATED',
          entityType: 'integration',
          entityId: id,
          details: parsed.data,
        });
        return nextList;
      });
      res.json({ integrations: updated });
    } catch (err) {
      next(err);
    }
  },
);
