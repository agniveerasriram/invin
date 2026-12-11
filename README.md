# Invin IMS — Enterprise Multi-Warehouse Inventory Management System

**Invin IMS** is a full-stack, PostgreSQL-backed Inventory Management System engineered with 4-role Role-Based Access Control (RBAC), real-time camera 1D barcode & QR scanning, multi-warehouse bin tracking, inbound/outbound order pipelines, financial valuation (FIFO / LIFO / WAC), immutable audit ledgers, and an RBAC-aware Inventory AI Assistant.

---

## 1. Chosen Vertical
**Industries** — Warehouse Operations, Supply Chain & Logistics, Wholesale Distribution, Retail Fulfillment, and Manufacturing Inventory Control.

---

## 2. Problem Identified
Growing warehouses and multi-site businesses frequently struggle with fragmented inventory tooling:
- **Stock Discrepancies & Race Conditions:** Spreadsheets or non-transactional apps allow negative stock, double-allocated sales orders, and silent edits to past stock records.
- **Unregistered Vendor Barcodes at Receiving:** Floor teams receive shipments with missing or unmapped manufacturer barcodes and either stall operations or create duplicate SKUs.
- **Role & Cost-Price Exposure:** Giving warehouse staff lookup access often exposes sensitive supplier cost prices, profit margins, and company-wide financial valuations—or requires maintaining separate disconnected tools.
- **Slow Cross-Module Lookup:** Staff waste time jumping between spreadsheets to check bin locations, low-stock reorder queues, pending Purchase Orders, and inter-warehouse transfers.

---

## 3. Target Audience
- **Administrators / Operations Directors:** Full oversight of multi-warehouse capacity, financial valuation, audit logs, integrations, user provisioning, and billing.
- **Inventory & Procurement Managers:** Catalog creation, SKU/EAN-13 barcode generation, order/write-off approvals, supplier/customer management, and ABC/turnover reporting.
- **Warehouse Floor Staff:** Mobile/desktop camera barcode scanning, quick `+1 / -1` stock counts, bin put-away, GRN dock receiving, and Sales Order pick-and-pack without seeing cost prices or financial reports.
- **Finance & Compliance Auditors:** Read-only verification of cost valuations, immutable stock ledgers, and system audit trails.

---

## 4. Proposed Solution
Invin IMS unifies operational scanning and enterprise inventory accounting into a single ACID-compliant web application:
1. **Strict Dual-Layer RBAC:** Enforced in both the React UI (hiding unauthorized navigation tabs, cost columns, and action buttons) and Express/PostgreSQL APIs (stripping `cost_price`/`unit_cost` fields at the projection layer and returning `403 Forbidden` on unauthorized routes).
2. **Real-Time Scan & Identify Hub:** Live rear-camera 1D/QR decoding (`@zxing/browser`) + image upload fallback + manual/USB keyboard-wedge lookup with smart unrecognized-code resolution (bind to existing unassigned-barcode products or pre-fill new SKU creation).
3. **Custom Company Onboarding:** Visitors can **Create Company Inventory** (naming their own company, selecting currency & primary warehouse, and choosing existing sample data or a fresh catalog), **Access with Existing** accounts, or **Skip** directly into the workspace.
4. **RBAC-Grounded AI Inventory Assistant:** Answers natural-language questions directly from live PostgreSQL inventory state (never inventing stock figures) while respecting the signed-in user's RBAC boundaries.

---

## 5. Approach and Logic (Workflows, Decision-Making & Rules)

### A. Role-Based Access Control (RBAC) Matrix
| Capability | Admin | Inventory Manager | Warehouse Staff | Auditor / Viewer |
| :--- | :---: | :---: | :---: | :---: |
| Product Catalog Read | Full | Full | Operational *(No Cost Price)* | Full *(Read-only)* |
| Create / Edit Products | Create & Edit | Create & Edit | No (`403`) | No (`403`) |
| Delete / Archive Products | Yes | No (`403`) | No (`403`) | No (`403`) |
| Assign / Generate Barcode & SKU | Yes | Yes | No (`403`) | No (`403`) |
| Stock Adjust / Pick & Pack / Transfers | Yes | Yes | Yes | No (`403`) |
| Approve Orders / Write-Offs / RMAs | Yes | Yes | No (`403`) | No (`403`) |
| Financial Valuation (FIFO/LIFO/WAC) & Audit Logs | Yes | Yes | No (`403`) | Yes *(Read-only)* |
| Manage Users, Roles & Billing | Yes | No (`403`) | No (`403`) | No (`403`) |

### B. Scan & Identify Decision Flow
```mermaid
flowchart TD
  A["Camera 1D/QR Scan or Manual SKU/Barcode"] --> B["GET /api/inventory/lookup?code=..."]
  B -->|"Exact Match on SKU or Barcode"| C["Product Summary Card + Warehouse/Bin Stock"]
  C --> D{"Role Check"}
  D -->|"Admin / Manager / Staff"| E["+1 / -1 Quick Stock Adjust + View Details"]
  D -->|"Auditor"| F["Read-Only View Details"]
  B -->|"Not Found (Unrecognized Code)"| G{"Role Check"}
  G -->|"Admin / Manager"| H["Bind to Existing Product (Unassigned First) OR Create Product Pre-filled"]
  G -->|"Staff / Auditor"| I["Show Unregistered Notice (Escalate to Manager/Admin)"]
```

### C. Underlying Inventory & Accounting Rules
- **ACID Concurrency & Negative-Stock Guard:** Stock mutations (`quick-adjust`, order approval/shipping, GRN receiving, inter-warehouse transfers, write-off approvals) run inside `BEGIN ... COMMIT` PostgreSQL transactions with `SELECT ... FOR UPDATE` row locks, enforcing `quantity_on_hand >= quantity_reserved >= 0`.
- **Sales Order Reservation Lifecycle:** Approving a Sales Order validates `quantity_available >= quantity_ordered` and reserves stock (`quantity_reserved += qty`); cancelling releases the reservation; shipping deducts both `quantity_on_hand` and `quantity_reserved` atomically.
- **Database-Level Immutability:** PostgreSQL `BEFORE UPDATE OR DELETE` triggers (`trg_stock_transactions_immutable`, `trg_audit_logs_immutable`) block any mutation or deletion of stock ledger and audit log entries.
- **Valuation & ABC Classification:** Computes **FIFO** (latest inbound cost layers), **LIFO** (earliest inbound cost layers), **Weighted Average Cost (WAC)**, **Inventory Turnover** (`COGS / WAC Value`), **30-day Dead Stock**, and cumulative **ABC Class (A: top 80%, B: next 15%, C: bottom 5%)** via a shared service (`server/src/services/valuation.ts`).
- **Duplicate Identifier Prevention:** Case-insensitive SKU uniqueness and non-null barcode uniqueness are checked pre-insert (`409 Conflict` with field pointer) and backed by database `UNIQUE` constraints.

---

## 6. Technology Stack
- **Frontend:** React 19, TypeScript, Vite 6 (route-level `React.lazy()` code-splitting), React Router 7, `@zxing/browser` (WebRTC 1D/QR camera & image scanner), `jsbarcode` (SVG 1D barcode labels), `qrcode` (canvas QR rendering), `lucide-react`
- **Backend:** Node.js 24, Express 5, TypeScript, Zod request validation, `crypto.scrypt` salted password hashing + HMAC-SHA256 HTTP-only cookie & Bearer auth, Helmet CSP, CSRF origin protection, sliding-window rate limiting
- **Database:** **Supabase PostgreSQL** (`pg.Pool` with TLS & Supavisor pooler support via `SUPABASE_DB_URL` / `DATABASE_URL` / `POSTGRES_URL`, or zero-config local embedded `@electric-sql/pglite` persisted in `./data/pgdata`)
- **Deployment Target:** Local Node server or Vercel (single-file serverless API handler `api/index.ts` + static Vite frontend `dist/client` via `vercel.json`)

---

## 7. How It Works (Main Features & Usage)

### Key Routes
- `/login` & `/forgot-password` — Sign in, Enterprise SSO (demo), Create Company Inventory (name your company), Skip, Access Existing, and password reset
- `/dashboard` — Role-customized KPIs, 14-day movement chart, low-stock alerts, and company onboarding card
- `/scan` *(and Top Utility Bar "Scan / Identify" modal)* — Camera/manual barcode & QR lookup, quick adjustment, and unrecognized code binding
- `/inventory/products`, `/inventory/products/create` *(alias `/inventory/create`)*, `/inventory/products/:id` — Master catalog, auto-generated SKU/EAN-13 codes, bulk CSV import/export, printable label sheets
- `/inventory/categories`, `/inventory/adjustments`, `/inventory/transfers` — Hierarchical categories, cycle counts/write-offs, and inter-warehouse transfers
- `/orders/purchase-orders`, `/orders/sales-orders`, `/orders/receiving`, `/orders/returns` — Full PO/SO pipelines, GRN dock receiving, packing slips, and RMA returns
- `/warehouses/locations` & `/warehouses/bins` — Capacity tracking and `aisle-rack-shelf-bin` coordinate mapping
- `/partners/suppliers` & `/partners/customers` — Vendor lead times and B2B/B2C client directories
- `/reports/valuation`, `/reports/movement`, `/reports/audit-logs` — FIFO/LIFO/WAC analytics, ABC analysis, velocity tiers, and immutable logs
- `/settings/users-roles`, `/settings/integrations`, `/settings/preferences` — Admin RBAC & billing management, channel integrations, and UOM/alert preferences
- **AI Inventory Assistant** *(Top Bar button)* — Natural-language queries across live stock, low-stock alerts, bins, orders, and valuations (RBAC-filtered)

### Seeded Demo Accounts & Quick Test Codes
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@invin.io` | `Admin@123` |
| **Inventory Manager** | `manager@invin.io` | `Manager@123` |
| **Warehouse Staff** | `staff@invin.io` | `Staff@123` |
| **Auditor / Viewer** | `auditor@invin.io` | `Auditor@123` |

- **Found Barcode:** `8901234567890` (`SKU-BAR-1001` — Zebra DS2278 Scanner)
- **Unassigned Barcode SKU:** `SKU-SEN-2002` (ready to test code binding)
- **Unrecognized Code:** `9998887776665` (triggers Bind to Existing / Create New Product for Admin & Manager)

---

## 8. Deployment Instructions

### Running Locally
```bash
# 1. Install dependencies
npm install

# 2. (Optional) Copy environment variables template
cp .env.example .env

# 3. Start development servers (Vite on :5173 + Express API on :4000)
npm run dev
```
The database schema (`server/src/db/schema.sql`) and sample data (`server/src/db/seed.ts`) initialize automatically in `./data/pgdata` on first run—no local PostgreSQL installation required.

### Production Build & Automated Tests
```bash
# Type-check, bundle client & server
npm run build

# Run 17 automated integration, RBAC, ACID, AI assistant & security tests
npm test

# Start compiled production server (http://localhost:4000)
npm start
```

### Connecting to Supabase (Local or Production)
1. Open your project in **Supabase Dashboard** -> **Connect** -> copy the **Transaction Pooler** (`port 6543`) or **Session Pooler** (`port 5432`) URI: `postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres`.
2. Copy `.env.example` to `.env` and set `SUPABASE_DB_URL=<your-supabase-uri>` (or `DATABASE_URL`).
3. Run `npm run db:seed` (or start the server with `npm run dev` / `npm start`) — the app checks `to_regclass('public.users')`, applies `server/src/db/schema.sql` under a PostgreSQL advisory lock, and seeds demo data automatically. *(You can also paste `server/src/db/schema.sql` directly into the Supabase SQL Editor if preferred.)*

### Deploying to Vercel + Supabase (Single-Function + Static SPA)
1. Connect **Supabase** to your Vercel project (either via Vercel's official **Supabase** integration which sets `POSTGRES_URL` automatically, or by manually adding `SUPABASE_DB_URL` / `DATABASE_URL`).
2. Import **`agniveerasriram/invin`** into Vercel (`https://vercel.com/new`).
3. Ensure these **Environment Variables** are configured in Vercel Project Settings:
   - `SUPABASE_DB_URL` *(or `POSTGRES_URL` from Vercel Supabase integration / `DATABASE_URL`)*
   - `AUTH_SECRET` — Random secret string (`>= 16` characters)
   - `GEMINI_API_KEY` or `OPENAI_API_KEY` *(optional, for LLM conversational refinement in AI Assistant)*
4. Deploy — `vercel.json` builds `dist/client` and routes `/api/*` to the single serverless entrypoint `api/index.ts`, which safely initializes the Supabase schema & seed data once on first cold start.

---

## 9. Assumptions and Limitations
- **Database Persistence on Serverless:** Embedded `PGlite` (`./data/pgdata`) persists locally on disk, whereas on Vercel serverless environments `/tmp` is ephemeral; a managed `DATABASE_URL` (Neon/Supabase/RDS) is required for durable cloud persistence.
- **Camera Scanning Hardware & HTTPS:** Live rear-camera decoding uses WebRTC (`navigator.mediaDevices.getUserMedia`), which requires HTTPS (or `localhost`) and a physical camera; desktops without a webcam can use the built-in **"Scan Barcode Image"** upload or **Manual Mode**.
- **Demo Authentication Helpers:** Email-only SSO (`ENABLE_DEMO_SSO`) and password-reset token preview (`demoResetToken`) are scoped for local/demo evaluation; production deployments require configuring an external OAuth/SAML IdP and SMTP mailer.
- **In-Memory Rate Limiting & AI Context:** The sliding-window rate limiter (`server/src/middleware/rateLimit.ts`) runs per Node/serverless instance (Redis recommended for multi-instance distributed limits), and the AI Assistant loads active catalog summaries in memory (SQL pre-filtering recommended for 10,000+ SKUs).
- **Automated Test Scope:** The `17` automated tests verify API, database triggers, RBAC, workflows, security headers, and serverless handler logic against in-memory PostgreSQL (`PGlite`); browser UI/camera verification is performed manually.

---

## 10. Live Application & Repository Links
- **GitHub Repository:** https://github.com/agniveerasriram/invin
- **Live Application Link (Vercel):** _Add your deployed `https://<your-project>.vercel.app` URL here once deployed via Vercel._

---

## 11. Architecture & Screenshots
- **Folder Map:**
  - `api/index.ts` & `vercel.json` — Single-file Vercel serverless entrypoint & rewrites
  - `shared/` — Shared RBAC matrix (`rbac.ts`), DTOs (`types.ts`), and code generators (`codes.ts`)
  - `server/src/` — Database schema/seed, valuation & AI services, security middleware, and REST routes
  - `client/src/` — Lazy-loaded React SPA, scanner/barcode components, and adaptive light/dark UI
- **Screenshots:** _Add screenshots of the Dashboard, Scan & Identify Hub, Product Catalog, Valuation Report, and AI Assistant here after capturing from your live deployment._
