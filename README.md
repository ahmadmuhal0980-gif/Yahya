# Yahya Business Hub

Offline-first POS counter billing, manufacturing & shop inventory, double-entry Khata ledgers, Profit & Loss reporting, printable A4/80mm invoices, bilingual Urdu/English voice invoicing, and Owner data exports for **Yahya Hardware & Kitchen Accessories**.

## Architecture Overview

- **Frontend (`src/`):** React 19 + TypeScript + Vite + Tailwind CSS + `vite-plugin-pwa` (installable PWA on Android mobile and desktop browsers).
- **Database & Auth (`src/firebase.ts`, `firestore.rules`, `firebase-blueprint.json`):** Firebase Authentication (Google Sign-In) and Cloud Firestore with `persistentLocalCache` + IndexedDB `offlineOutbox.ts` idempotency queue.
- **Backend (`server.ts`):** Express server serving the Vite SPA (`dist/` in production) and server-side Gemini AI voice routes (`/api/voice/transcribe`, `/api/voice/parse-invoice`), plus Owner-authenticated source code archive export (`/api/export/source-zip`).
- **Pure Business & Export Engines (`src/services/`):**
  - `accountingEngine.ts` & `accountingService.ts` — atomic invoices, weighted-average COGS, double-entry Khata, voiding, P&L.
  - `reportEngine.ts` & `pdfService.ts` — client-side A4/80mm thermal PDFs and 7 business report suites.
  - `ownerExportEngine.ts` & `ownerExportService.ts` — strictly read-only paginated JSON & CSV Owner exports with SHA-256 verification.
  - `productionStore.ts` — IndexedDB local manufacturing batch log (`yahya_hub_production_v1`).

## Firestore Collections

- `/users/{userId}` — Staff profiles and RBAC roles (`owner`, `representative`, `pending`).
- `/parties/{partyId}` — Customer and vendor accounts.
- `/products/{productId}` — Inventory SKUs, sale prices, stock quantities, and reorder levels.
- `/product_costs/{productId}` — Weighted-average purchase cost per SKU.
- `/invoices/{invoiceId}` — Sales, purchase, and return invoices (with nested `items[]`).
- `/ledger_entries/{entryId}` — Append-only double-entry Khata ledger rows.
- `/expenses/{expenseId}` — Owner-only shop and factory operating expenses.
- *Subcollections:* None.

## Environment Variables

Configure via `.env` (never commit `.env` to version control; see `.env.example`):

- `GEMINI_API_KEY` — Server-side Gemini API key used only in `server.ts` for optional voice billing routes. Core POS, inventory, Khata, PDF, and exports work without it.
- `PORT` — HTTP server port (defaults to `3000`).
- `APP_URL` — Public application URL.

Firebase client configuration lives in `firebase-applet-config.json` (public Firebase Web SDK identifiers; security is enforced server-side by `firestore.rules`).

## Local Setup, Verification & Build

```bash
npm install
npm run lint
npm run build
npx tsx --test tests/accounting.test.ts tests/reports.test.ts tests/rules-audit.test.ts tests/owner-export.test.ts tests/source-zip.test.ts
npm run dev
```

For production builds:

```bash
npm run build
NODE_ENV=production npm start
```

## Cloudflare Pages

See [`CLOUDFLARE_DEPLOY_URDU.md`](./CLOUDFLARE_DEPLOY_URDU.md) for Urdu deployment steps, Firebase setup, offline-sync testing, and the limitations of the separate Express/AI backend. Cloudflare Pages build output is `dist`.
