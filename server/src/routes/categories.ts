import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';

export const categoriesRouter = Router();
categoriesRouter.use(authenticate);

const categorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  parent_id: z.number().int().positive().nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  tags: z.array(z.string().trim().min(1)).default([]),
});

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || `cat-${Date.now()}`;
}

categoriesRouter.get('/', requirePermission('products:read'), async (_req, res, next) => {
  try {
    const db = await getDb();
    const result = await db.query(
      `SELECT c.id, c.name, c.slug, c.parent_id, p.name AS parent_name, c.description, c.tags,
              COUNT(pr.id) FILTER (WHERE pr.is_active = TRUE)::int AS product_count
       FROM categories c
       LEFT JOIN categories p ON p.id = c.parent_id
       LEFT JOIN products pr ON pr.category_id = c.id
       GROUP BY c.id, p.name
       ORDER BY COALESCE(c.parent_id, c.id), c.parent_id NULLS FIRST, c.name ASC`,
    );
    res.json({ categories: result.rows });
  } catch (err) {
    next(err);
  }
});

categoriesRouter.post('/', requirePermission('categories:manage'), async (req, res, next) => {
  try {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid category payload', issues: parsed.error.issues });
      return;
    }

    const db = await getDb();
    let slug = toSlug(parsed.data.name);
    const exists = await db.query('SELECT 1 FROM categories WHERE slug = $1', [slug]);
    if (exists.rows.length > 0) slug = `${slug}-${Date.now().toString().slice(-4)}`;

    const inserted = await db.transaction(async (tx) => {
      const r = await tx.query(
        `INSERT INTO categories (name, slug, parent_id, description, tags)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         RETURNING *`,
        [
          parsed.data.name,
          slug,
          parsed.data.parent_id ?? null,
          parsed.data.description ?? null,
          JSON.stringify(parsed.data.tags),
        ],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'CATEGORY_CREATED',
        entityType: 'category',
        entityId: (r.rows[0] as { id: number }).id,
        details: { name: parsed.data.name },
      });
      return r.rows[0];
    });

    res.status(201).json({ category: inserted });
  } catch (err) {
    next(err);
  }
});

categoriesRouter.patch('/:id', requirePermission('categories:manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = categorySchema.partial().safeParse(req.body);
    if (!Number.isFinite(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid category update payload' });
      return;
    }
    if (parsed.data.parent_id === id) {
      res.status(400).json({ error: 'Category cannot be its own parent.' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE categories SET
           name = COALESCE($1, name),
           parent_id = CASE WHEN $2::boolean THEN $3 ELSE parent_id END,
           description = CASE WHEN $4::boolean THEN $5 ELSE description END,
           tags = COALESCE($6::jsonb, tags)
         WHERE id = $7
         RETURNING *`,
        [
          parsed.data.name ?? null,
          parsed.data.parent_id !== undefined,
          parsed.data.parent_id ?? null,
          parsed.data.description !== undefined,
          parsed.data.description ?? null,
          parsed.data.tags ? JSON.stringify(parsed.data.tags) : null,
          id,
        ],
      );
      if (!r.rows[0]) return null;
      await recordAudit(tx, {
        user: req.user!,
        action: 'CATEGORY_UPDATED',
        entityType: 'category',
        entityId: id,
        details: parsed.data as Record<string, unknown>,
      });
      return r.rows[0];
    });

    if (!updated) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    res.json({ category: updated });
  } catch (err) {
    next(err);
  }
});

categoriesRouter.delete('/:id', requirePermission('categories:manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid category ID' });
      return;
    }

    const db = await getDb();
    const deleted = await db.transaction(async (tx) => {
      const r = await tx.query('DELETE FROM categories WHERE id = $1 RETURNING id, name', [id]);
      if (!r.rows[0]) return false;
      await recordAudit(tx, {
        user: req.user!,
        action: 'CATEGORY_DELETED',
        entityType: 'category',
        entityId: id,
        details: { name: (r.rows[0] as { name: string }).name },
      });
      return true;
    });

    if (!deleted) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});
