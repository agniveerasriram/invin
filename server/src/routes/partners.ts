import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';

export const partnersRouter = Router();
partnersRouter.use(authenticate);

partnersRouter.get('/', requirePermission('partners:read'), async (req, res, next) => {
  try {
    const type = typeof req.query.type === 'string' ? req.query.type.toUpperCase() : null;
    const db = await getDb();
    const params: unknown[] = [];
    let filter = '';
    if (type === 'SUPPLIER' || type === 'CUSTOMER') {
      params.push(type);
      filter = 'WHERE p.type = $1';
    }

    const result = await db.query(
      `SELECT p.*,
              COUNT(o.id)::int AS order_count,
              COALESCE(SUM(o.total_amount), 0)::float AS total_order_value
       FROM partners p
       LEFT JOIN orders o ON o.partner_id = p.id AND o.status <> 'CANCELLED'
       ${filter}
       GROUP BY p.id
       ORDER BY p.name ASC`,
      params,
    );
    res.json({ partners: result.rows });
  } catch (err) {
    next(err);
  }
});

const partnerSchema = z.object({
  type: z.enum(['SUPPLIER', 'CUSTOMER']),
  name: z.string().trim().min(2).max(160),
  email: z.string().email().nullable().optional(),
  phone: z.string().max(40).nullable().optional(),
  address: z.string().max(300).nullable().optional(),
  lead_time_days: z.number().int().min(0).default(5),
  payment_terms: z.string().max(60).default('Net 30'),
  is_active: z.boolean().default(true),
});

partnersRouter.post('/', requirePermission('partners:manage'), async (req, res, next) => {
  try {
    const parsed = partnerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid partner payload', issues: parsed.error.issues });
      return;
    }

    const db = await getDb();
    const created = await db.transaction(async (tx) => {
      const r = await tx.query(
        `INSERT INTO partners (type, name, email, phone, address, lead_time_days, payment_terms, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          parsed.data.type,
          parsed.data.name,
          parsed.data.email ?? null,
          parsed.data.phone ?? null,
          parsed.data.address ?? null,
          parsed.data.lead_time_days,
          parsed.data.payment_terms,
          parsed.data.is_active,
        ],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'PARTNER_CREATED',
        entityType: 'partner',
        entityId: (r.rows[0] as { id: number }).id,
        details: { type: parsed.data.type, name: parsed.data.name },
      });
      return r.rows[0];
    });

    res.status(201).json({ partner: created });
  } catch (err) {
    next(err);
  }
});

partnersRouter.patch('/:id', requirePermission('partners:manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = partnerSchema.partial().safeParse(req.body);
    if (!Number.isFinite(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid partner update' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE partners SET
           name = COALESCE($1, name),
           email = COALESCE($2, email),
           phone = COALESCE($3, phone),
           address = COALESCE($4, address),
           lead_time_days = COALESCE($5, lead_time_days),
           payment_terms = COALESCE($6, payment_terms),
           is_active = COALESCE($7, is_active)
         WHERE id = $8
         RETURNING *`,
        [
          parsed.data.name ?? null,
          parsed.data.email ?? null,
          parsed.data.phone ?? null,
          parsed.data.address ?? null,
          parsed.data.lead_time_days ?? null,
          parsed.data.payment_terms ?? null,
          parsed.data.is_active ?? null,
          id,
        ],
      );
      if (!r.rows[0]) return null;
      await recordAudit(tx, {
        user: req.user!,
        action: 'PARTNER_UPDATED',
        entityType: 'partner',
        entityId: id,
        details: parsed.data as Record<string, unknown>,
      });
      return r.rows[0];
    });

    if (!updated) {
      res.status(404).json({ error: 'Partner not found' });
      return;
    }
    res.json({ partner: updated });
  } catch (err) {
    next(err);
  }
});
