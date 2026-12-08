# Invin IMS — Full-Stack Inventory Management System

A full-stack, PostgreSQL-backed Inventory Management System with strict 4-role RBAC enforcement, real-time camera 1D barcode & QR scanning, multi-warehouse stock tracking, order fulfillment pipelines, financial valuation (FIFO / LIFO / WAC), immutable ledger & audit trails, and an RBAC-aware Inventory AI Assistant.

## Tech Stack
- **Frontend:** React 19, TypeScript, Vite (with route & scanner lazy code-splitting), React Router 7, `@zxing/browser` (WebRTC 1D/QR camera & image scanner), `jsbarcode` (SVG 1D labels), `qrcode` (canvas QR codes), `lucide-react`
- **Backend:** Node.js + Express 5, TypeScript, Zod validation, `crypto.scrypt` password hashing, HMAC-SHA256 HTTP-only cookie & Bearer authentication, Helmet CSP, CSRF origin protection, sliding-window rate limiting
- **Database:** PostgreSQL (`pg` when `DATABASE_URL` is configured, or embedded `@electric-sql/pglite` persisted in `./data/pgdata` with zero external database setup required)

## Quick Start

```bash
npm install
npm run dev
```

- Web UI (Vite dev server): `http://localhost:5173`
- API server: `http://localhost:4000`

### Production Build & Run

```bash
npm run build
npm start
```

### Automated Tests (RBAC, ACID, Orders, RMA, CSV, AI Assistant, Security)

```bash
npm test
```

## Demo Accounts (Seeded Automatically)

| Role | Email | Password | Capabilities |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@invin.io` | `Admin@123` | Full access, product delete, user/role/billing management |
| **Inventory Manager** | `manager@invin.io` | `Manager@123` | Catalog create/edit (no delete), code assignment, approvals, reports |
| **Warehouse Staff** | `staff@invin.io` | `Staff@123` | Operational catalog (no cost prices), scanner, stock adjust, pick & pack |
| **Auditor / Viewer** | `auditor@invin.io` | `Auditor@123` | Read-only catalog, scanner, financial & audit reports |

## Architecture Overview
- `shared/rbac.ts` & `shared/types.ts` — Shared 4-role permission matrix and API DTOs used identically by frontend and backend.
- `api/index.ts` & `vercel.json` — Single-file Vercel serverless API handler and SPA rewrite configuration.
- `server/src/db/` — PostgreSQL schema (`schema.sql` with 16 ACID tables & immutable triggers), adapter (`index.ts`), and auto-seeding (`seed.ts`).
- `server/src/services/` — Shared FIFO/LIFO/WAC valuation & ABC analysis engine (`valuation.ts`) and RBAC-grounded Inventory AI engine (`assistantEngine.ts`).
- `server/src/routes/` — REST endpoints for auth, dashboard, products, inventory, orders/GRN/RMA, warehouses/bins, partners, reports, settings, and AI assistant.
- `client/src/` — Lazy-loaded React SPA with accessible native `<dialog>` modals, container-responsive tables, adaptive `light-dark()` theming, and printable barcode/packing-slip views.

## Vercel Deployment (Single-Function + Static SPA)
1. Provision a PostgreSQL database (e.g., **Neon** or **Supabase**) and copy its connection string.
2. Push this repository to GitHub (`main` branch) and import it in Vercel.
3. Add these Vercel **Environment Variables**:
   - `DATABASE_URL` = your PostgreSQL connection URL
   - `AUTH_SECRET` = a random secret string (`>= 16` characters)
   - `GEMINI_API_KEY` or `OPENAI_API_KEY` *(optional, for LLM refinement in AI Assistant)*
4. Deploy — Vercel automatically builds `dist/client` via `vercel.json` and routes `/api/*` to the single serverless handler `api/index.ts`, auto-creating tables and seeding demo accounts on first cold start.

## Environment Variables (Optional)
Copy `.env.example` to `.env`:
- `PORT` (default `4000`)
- `AUTH_SECRET` (HMAC signing secret; required `>= 16` chars in `NODE_ENV=production`)
- `DATABASE_URL` (PostgreSQL connection URL; omit to use embedded persisted PGlite in `./data/pgdata`)
- `GEMINI_API_KEY` / `OPENAI_API_KEY` (optional LLM keys for conversational AI refinement; assistant runs locally from live PostgreSQL without keys)
- `ENABLE_DEMO_SSO` (set `true` only if enabling email-based demo SSO in production)
