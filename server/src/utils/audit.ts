import type { AuthUser } from '../../../shared/types.js';
import type { DbClient } from '../db/index.js';

export async function recordAudit(
  db: DbClient,
  params: {
    user: Pick<AuthUser, 'id' | 'email' | 'role'> | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (user_id, user_email, user_role, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      params.user?.id ?? null,
      params.user?.email ?? 'system',
      params.user?.role ?? 'SYSTEM',
      params.action,
      params.entityType,
      params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
      JSON.stringify(params.details ?? {}),
    ],
  );
}

export async function recordStockTransaction(
  db: DbClient,
  params: {
    productId: number;
    warehouseId: number;
    binId?: number | null;
    type: 'IN' | 'OUT' | 'ADJUST' | 'TRANSFER';
    quantityChange: number;
    unitCost?: number | null;
    reason?: string | null;
    referenceType?: string | null;
    referenceId?: string | null;
    userId: number;
    timestamp?: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO stock_transactions
      (product_id, warehouse_id, bin_id, type, quantity_change, unit_cost, reason, reference_type, reference_id, user_id, timestamp)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, NOW()))`,
    [
      params.productId,
      params.warehouseId,
      params.binId ?? null,
      params.type,
      params.quantityChange,
      params.unitCost ?? null,
      params.reason ?? null,
      params.referenceType ?? null,
      params.referenceId ?? null,
      params.userId,
      params.timestamp ?? null,
    ],
  );
}
