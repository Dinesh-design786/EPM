# EPM Referral Community

Cloud-first India job discovery, application, résumé-matching, company-review, and admin publishing platform built with **Node.js ESM** and **Supabase (PostgreSQL + Auth + Private Storage)**.

> **No SQLite or mock data in runtime:** The server fails fast unless live cloud environment variables are configured in `.env` (see [.env.example](.env.example)).

## Quick start (live cloud keys)

1. Use **Node.js 24 LTS** (`.nvmrc`) and run `npm ci`.
2. In your **Supabase project SQL editor**, run migrations in order:
   - `supabase/migrations/202612140001_epm_jobs.sql` *(if starting fresh)*
   - `supabase/migrations/202612190001_epm_production_schema.sql` *(normalized schema, RLS, private `epm-resumes` bucket, and atomic RPCs)*
3. Copy `.env.example` to `.env` and fill in your live keys:
   - Required: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
   - Payments: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - Optional: `EPM_ENCRYPTION_KEY` (BYOK persistence), `EPM_INGEST_SECRET` (n8n ingestion), `FIREBASE_*` (Google sign-in bridge)
4. Promote your first admin user in Supabase SQL:
   ```sql
   update public.epm_profiles set role = 'admin' where email = 'you@company.com';
   ```
   Enroll TOTP MFA in Supabase Auth (or set `EPM_REQUIRE_ADMIN_MFA=false` only for initial staging bootstrap).
5. Run `npm start` (or double-click `Start EPM.cmd`). Health probes: `GET /healthz` and `GET /readyz`.
6. Run `npm test` to verify validation, crypto, HMAC webhook verification, RBAC, storage magic-byte checks, confirmation policies, and skill matching.

## Architecture overview

| Path | Responsibility |
| --- | --- |
| `server.mjs` | HTTP server, security headers (CSP/HSTS), host/origin guards, health probes, graceful shutdown |
| `server/config.mjs` | Fail-fast live cloud environment validator |
| `server/db/` | Supabase client (`supabase.mjs`) and normalized FTS-indexed job repository (`jobs.mjs`) |
| `server/auth/` | Stateless Postgres sessions & PKCE OAuth (`sessions.mjs`), candidate auth, admin MFA auth, RBAC, email budget guard |
| `server/routes/` | Jobs & saved jobs, Razorpay checkout + webhooks, atomic applications + company portal, résumé upload, BYOK AI adapter, n8n ingestion |
| `server/storage.mjs` | Private Supabase Storage (`epm-resumes`) with magic-byte validation & signed download URLs |
| `public/pages/` | Login (`/`), job board (`/jobs`), résumé checker (`/resume`), company portal (`/company`), admin desk (`/admin`) |
| `public/scripts/` | Vanilla ES modules + client-side PDF/DOCX extraction (`extract.mjs`) and skill matching (`matching.mjs`) |
| `supabase/migrations/` | Production PostgreSQL schema, RLS, Storage bucket, and atomic concurrency-safe RPCs |

## Key security & reliability notes

- **Atomic credits:** `epm_apply_with_credit` locks the active subscription row (`FOR UPDATE`), prevents duplicate charges via `(user_id, job_id, subscription_id)`, and writes an immutable `credit_ledger` entry.
- **Idempotent payments:** `POST /api/payments/razorpay/webhook` verifies `x-razorpay-signature` over raw request bytes and invokes `epm_activate_subscription`.
- **Confirmation emails:** Paused by default (`EPM_AUTH_EMAILS=false`). Enable only after configuring custom SMTP and bounce suppression in Supabase Auth.
- **Automated ingestion:** `POST /api/ingest/jobs` authenticates via `X-EPM-Signature` (HMAC-SHA256) or `X-EPM-Ingest-Key`, deduplicates via SHA-256 fingerprint, and always forces `Pending Review` (never auto-publishes).
