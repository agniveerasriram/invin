import { Router } from 'express';
import { z } from 'zod';
import { getRolePermissions, type Role } from '../../../shared/rbac.js';
import { getDb } from '../db/index.js';
import { AUTH_COOKIE_NAME, authenticate } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { recordAudit } from '../utils/audit.js';
import {
  generateRandomToken,
  hashPassword,
  sha256Hex,
  signToken,
  verifyPassword,
} from '../utils/crypto.js';

export const authRouter = Router();

const authLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: Number(process.env.AUTH_RATE_LIMIT_MAX || 60),
  keyPrefix: 'auth',
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const ssoSchema = z.object({
  provider: z.enum(['google', 'okta', 'azure_ad']),
  email: z.string().email(),
});

const forgotSchema = z.object({
  email: z.string().email(),
});

const resetSchema = z.object({
  token: z.string().min(10),
  newPassword: z.string().min(8),
});

function setAuthCookie(
  req: import('express').Request,
  res: import('express').Response,
  token: string,
): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge: 1000 * 60 * 60 * 12,
    path: '/',
  });
}

authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }

    const db = await getDb();
    const result = await db.query<{
      id: number;
      email: string;
      name: string;
      password_hash: string;
      role: Role;
      is_active: boolean;
      sso_provider: string | null;
    }>(
      'SELECT id, email, name, password_hash, role, is_active, sso_provider FROM users WHERE LOWER(email) = LOWER($1)',
      [parsed.data.email.trim()],
    );

    const userRow = result.rows[0];
    if (!userRow || !verifyPassword(parsed.data.password, userRow.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!userRow.is_active) {
      res.status(403).json({ error: 'Your account has been deactivated. Contact an Administrator.' });
      return;
    }

    const token = signToken({ sub: userRow.id, email: userRow.email, role: userRow.role });
    setAuthCookie(req, res, token);

    const user = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      is_active: userRow.is_active,
      sso_provider: userRow.sso_provider,
    };

    await recordAudit(db, {
      user,
      action: 'AUTH_LOGIN',
      entityType: 'user',
      entityId: user.id,
      details: { method: 'password' },
    });

    res.json({ user, token, permissions: getRolePermissions(user.role) });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/sso', authLimiter, async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEMO_SSO !== 'true') {
      res.status(501).json({
        error: 'External SSO IdP integration is not configured for production (set ENABLE_DEMO_SSO=true only for demo environments).',
      });
      return;
    }

    const parsed = ssoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid SSO provider and email are required.' });
      return;
    }

    const db = await getDb();
    const result = await db.query<{
      id: number;
      email: string;
      name: string;
      role: Role;
      is_active: boolean;
    }>(
      'SELECT id, email, name, role, is_active FROM users WHERE LOWER(email) = LOWER($1)',
      [parsed.data.email.trim()],
    );

    const userRow = result.rows[0];
    if (!userRow) {
      res.status(404).json({ error: 'No workspace account linked to this SSO email.' });
      return;
    }
    if (!userRow.is_active) {
      res.status(403).json({ error: 'Account is deactivated.' });
      return;
    }

    await db.query('UPDATE users SET sso_provider = $1, updated_at = NOW() WHERE id = $2', [
      parsed.data.provider,
      userRow.id,
    ]);

    const token = signToken({ sub: userRow.id, email: userRow.email, role: userRow.role });
    setAuthCookie(req, res, token);

    const user = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      is_active: userRow.is_active,
      sso_provider: parsed.data.provider,
    };

    await recordAudit(db, {
      user,
      action: 'AUTH_SSO_LOGIN',
      entityType: 'user',
      entityId: user.id,
      details: { provider: parsed.data.provider },
    });

    res.json({ user, token, permissions: getRolePermissions(user.role) });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', authenticate, async (req, res, next) => {
  try {
    const db = await getDb();
    if (req.user) {
      await recordAudit(db, {
        user: req.user,
        action: 'AUTH_LOGOUT',
        entityType: 'user',
        entityId: req.user.id,
      });
    }
    res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/company-info', async (_req, res, next) => {
  try {
    const db = await getDb();
    const prefRes = await db.query<{ value: { companyName?: string; onboardingStatus?: string } }>(
      "SELECT value FROM system_settings WHERE key = 'preferences'",
    );
    res.json({
      companyName: prefRes.rows[0]?.value?.companyName || 'Invin Enterprise Logistics',
      onboardingStatus: prefRes.rows[0]?.value?.onboardingStatus || 'PENDING',
    });
  } catch (err) {
    next(err);
  }
});

const registerCompanySchema = z.object({
  companyName: z.string().trim().min(2).max(160),
  adminName: z.string().trim().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8),
  currency: z.string().trim().min(3).max(5).default('USD'),
  warehouseName: z.string().trim().max(120).optional(),
  inventoryMode: z.enum(['existing', 'fresh']).default('existing'),
});

authRouter.post('/register-company', authLimiter, async (req, res, next) => {
  try {
    const parsed = registerCompanySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid company name, admin name, email, and 8+ char password are required.' });
      return;
    }

    const db = await getDb();
    const data = parsed.data;

    const created = await db.transaction(async (tx) => {
      const exists = await tx.query('SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)', [
        data.email.trim(),
      ]);
      if (exists.rows.length > 0) {
        const err = new Error('An account with this email already exists. Use Access Existing to sign in.') as Error & {
          status?: number;
        };
        err.status = 409;
        throw err;
      }

      const userRes = await tx.query<{
        id: number;
        email: string;
        name: string;
        role: Role;
        is_active: boolean;
      }>(
        `INSERT INTO users (email, name, password_hash, role, is_active)
         VALUES ($1, $2, $3, 'ADMIN', TRUE)
         RETURNING id, email, name, role, is_active`,
        [data.email.trim().toLowerCase(), data.adminName, hashPassword(data.password)],
      );
      const user = userRes.rows[0];

      const curRes = await tx.query<{ value: Record<string, unknown> }>(
        "SELECT value FROM system_settings WHERE key = 'preferences'",
      );
      const curPrefs = curRes.rows[0]?.value ?? {
        valuationMethod: 'WAC',
        defaultLowStockThreshold: 15,
        autoReorderAlerts: true,
        taxRatePercent: 8.25,
        unitsOfMeasure: ['EA', 'BOX', 'PACK', 'BUNDLE', 'ROLL', 'CASE', 'PALLET', 'KG', 'L'],
      };

      const nextPrefs = {
        ...curPrefs,
        companyName: data.companyName,
        currency: data.currency.toUpperCase(),
        onboardingStatus: 'COMPLETED',
      };

      await tx.query(
        `INSERT INTO system_settings (key, value, updated_at)
         VALUES ('preferences', $1::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [JSON.stringify(nextPrefs)],
      );

      if (data.warehouseName?.trim()) {
        const codeBase =
          data.warehouseName
            .replace(/[^a-zA-Z0-9]/g, '')
            .toUpperCase()
            .slice(0, 4) || 'MAIN';
        const code = `WH-${codeBase}-${String(Date.now()).slice(-3)}`;
        const whRes = await tx.query<{ id: number }>(
          `INSERT INTO warehouses (name, code, address, bin_code, capacity_units, is_active)
           VALUES ($1, $2, $3, 'A1-R01-S1-B01', 25000, TRUE)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [data.warehouseName.trim(), code, `${data.companyName} Primary Hub`],
        );
        if (whRes.rows[0]) {
          await tx.query(
            `INSERT INTO warehouse_bins (warehouse_id, bin_code, aisle, rack, shelf, bin, capacity, is_active)
             VALUES ($1, 'A1-R01-S1-B01', 'A1', 'R01', 'S1', 'B01', 1200, TRUE)`,
            [whRes.rows[0].id],
          );
        }
      }

      if (data.inventoryMode === 'fresh') {
        await tx.query('UPDATE products SET is_active = FALSE, updated_at = NOW() WHERE is_active = TRUE');
      }

      await recordAudit(tx, {
        user,
        action: 'COMPANY_INVENTORY_CREATED',
        entityType: 'settings',
        entityId: data.companyName,
        details: { inventoryMode: data.inventoryMode, warehouseName: data.warehouseName || null },
      });

      return user;
    });

    const token = signToken({ sub: created.id, email: created.email, role: created.role });
    setAuthCookie(req, res, token);

    res.status(201).json({
      user: created,
      token,
      permissions: getRolePermissions(created.role),
      companyName: data.companyName,
      onboardingStatus: 'COMPLETED',
    });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 409) {
      res.status(409).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

authRouter.get('/me', authenticate, async (req, res, next) => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    const db = await getDb();
    const prefRes = await db.query<{ value: { companyName?: string; onboardingStatus?: string } }>(
      "SELECT value FROM system_settings WHERE key = 'preferences'",
    );
    res.json({
      user: req.user,
      permissions: getRolePermissions(req.user.role),
      companyName: prefRes.rows[0]?.value?.companyName || 'Invin Enterprise Logistics',
      onboardingStatus: prefRes.rows[0]?.value?.onboardingStatus || 'PENDING',
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/forgot-password', authLimiter, async (req, res, next) => {
  try {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }

    const db = await getDb();
    const userRes = await db.query<{ id: number; email: string; role: Role }>(
      'SELECT id, email, role FROM users WHERE LOWER(email) = LOWER($1) AND is_active = TRUE',
      [parsed.data.email.trim()],
    );

    let demoResetToken: string | undefined;
    if (userRes.rows[0]) {
      const rawToken = generateRandomToken(20);
      const tokenHash = sha256Hex(rawToken);
      await db.query(
        `INSERT INTO password_resets (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '30 minutes')`,
        [userRes.rows[0].id, tokenHash],
      );
      await recordAudit(db, {
        user: userRes.rows[0],
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        entityType: 'user',
        entityId: userRes.rows[0].id,
      });
      if (process.env.NODE_ENV !== 'production') {
        demoResetToken = rawToken;
      }
    }

    res.json({
      message: 'If an active account matches that email, password reset instructions have been issued.',
      ...(demoResetToken ? { demoResetToken } : {}),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reset-password', authLimiter, async (req, res, next) => {
  try {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid reset token and new password (>= 8 chars) required.' });
      return;
    }

    const db = await getDb();
    const tokenHash = sha256Hex(parsed.data.token.trim());
    const resetRes = await db.query<{ id: number; user_id: number }>(
      `SELECT id, user_id FROM password_resets
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()`,
      [tokenHash],
    );

    const row = resetRes.rows[0];
    if (!row) {
      res.status(400).json({ error: 'Invalid or expired reset token.' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
        hashPassword(parsed.data.newPassword),
        row.user_id,
      ]);
      await tx.query('UPDATE password_resets SET used_at = NOW() WHERE id = $1', [row.id]);
      const userInfo = await tx.query<{ id: number; email: string; role: Role }>(
        'SELECT id, email, role FROM users WHERE id = $1',
        [row.user_id],
      );
      if (userInfo.rows[0]) {
        await recordAudit(tx, {
          user: userInfo.rows[0],
          action: 'AUTH_PASSWORD_RESET_COMPLETED',
          entityType: 'user',
          entityId: row.user_id,
        });
      }
    });

    res.json({ message: 'Password updated successfully. You may now sign in.' });
  } catch (err) {
    next(err);
  }
});
