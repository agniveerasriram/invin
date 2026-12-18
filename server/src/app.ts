import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { assistantRouter } from './routes/assistant.js';
import { authRouter } from './routes/auth.js';
import { AUTH_COOKIE_NAME } from './middleware/auth.js';
import { categoriesRouter } from './routes/categories.js';
import { dashboardRouter } from './routes/dashboard.js';
import { inventoryRouter } from './routes/inventory.js';
import { ordersRouter } from './routes/orders.js';
import { partnersRouter } from './routes/partners.js';
import { productsRouter } from './routes/products.js';
import { reportsRouter } from './routes/reports.js';
import { settingsRouter } from './routes/settings.js';
import { warehousesRouter } from './routes/warehouses.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set(
    [
      process.env.CLIENT_ORIGIN || 'http://localhost:5173',
      `http://localhost:${process.env.PORT || 4000}`,
      `http://127.0.0.1:${process.env.PORT || 4000}`,
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
      process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : '',
    ].filter(Boolean),
  );

  const isOriginAllowed = (origin: string | undefined, hostHeader?: string): boolean => {
    if (!origin) return true;
    if (allowedOrigins.has(origin)) return true;
    if (hostHeader && (origin === `http://${hostHeader}` || origin === `https://${hostHeader}`)) {
      return true;
    }
    // On Vercel, trust the app's own domain regardless of CLIENT_ORIGIN misconfiguration.
    if (
      process.env.VERCEL &&
      process.env.VERCEL_PROJECT_PRODUCTION_URL &&
      origin === `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    ) {
      return true;
    }
    return false;
  };

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );

  // CSRF origin guard for cookie-authenticated state-changing requests
  app.use(cookieParser());
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const hasCookieSession = Boolean(req.cookies?.[AUTH_COOKIE_NAME]);
    const hasBearer = req.headers.authorization?.startsWith('Bearer ');
    const origin = req.headers.origin;
    if (isMutating && hasCookieSession && !hasBearer && !isOriginAllowed(origin, req.headers.host)) {
      res.status(403).json({ error: 'Cross-origin state mutation blocked by CSRF policy.' });
      return;
    }
    next();
  });

  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      if (isOriginAllowed(origin, req.headers.host)) {
        callback(null, { origin: true, credentials: true });
      } else {
        const err = new Error('Origin not allowed by CORS policy') as Error & { status?: number };
        err.status = 403;
        callback(err, { origin: false });
      }
    }),
  );
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'invin-ims-api', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/assistant', assistantRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/categories', categoriesRouter);
  app.use('/api/warehouses', warehousesRouter);
  app.use('/api/partners', partnersRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/settings', settingsRouter);

  // Serve built frontend in production when present
  const distClient = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(distClient)) {
    app.use(express.static(distClient));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distClient, 'index.html'));
    });
  }

  app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) {
      console.error('[API Error]', err);
    }
    res.status(status).json({
      error: status >= 500 ? 'Internal server error' : err.message,
    });
  });

  return app;
}
