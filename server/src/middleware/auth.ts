import type { NextFunction, Request, Response } from 'express';
import { hasAnyPermission, hasPermission, type Permission, type Role } from '../../../shared/rbac.js';
import type { AuthUser } from '../../../shared/types.js';
import { getDb } from '../db/index.js';
import { verifyToken } from '../utils/crypto.js';

export const AUTH_COOKIE_NAME = 'invin_session';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const cookieToken = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;

    const rawToken = cookieToken || bearerToken;
    if (!rawToken) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const payload = verifyToken(rawToken);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    const db = await getDb();
    const result = await db.query<{
      id: number;
      email: string;
      name: string;
      role: Role;
      is_active: boolean;
      sso_provider: string | null;
    }>(
      'SELECT id, email, name, role, is_active, sso_provider FROM users WHERE id = $1',
      [payload.sub],
    );

    const user = result.rows[0];
    if (!user || !user.is_active) {
      res.status(401).json({ error: 'Account inactive or not found' });
      return;
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasPermission(req.user.role, permission)) {
      res.status(403).json({
        error: 'Forbidden: insufficient role permissions',
        requiredPermission: permission,
        role: req.user.role,
      });
      return;
    }
    next();
  };
}

export function requireAnyPermission(permissions: Permission[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasAnyPermission(req.user.role, permissions)) {
      res.status(403).json({
        error: 'Forbidden: insufficient role permissions',
        requiredPermissions: permissions,
        role: req.user.role,
      });
      return;
    }
    next();
  };
}
