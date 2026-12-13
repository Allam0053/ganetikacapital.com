# Ganetika Capital Partners — Online Document Signing Setup Guide

This guide walks through deploying the Supabase database schema, Storage bucket, `signing-api` Edge Function, and Hostinger SMTP email configuration.

---

## 1. Run the SQL Migration in Supabase

1. Open your **Supabase Dashboard** for project `whgsolhymmnraavyqvii` (`https://supabase.com/dashboard/project/whgsolhymmnraavyqvii`).
2. Go to **SQL Editor** → **New Query**.
3. Copy the entire contents of `supabase/migrations/20261213_signing_platform.sql` and click **Run**.

This creates:
- Tables: `signing_envelopes`, `envelope_signers`, `envelope_fields`, `envelope_audit_events`
- Private Storage bucket: `lp-agreements` (PDF & PNG, 50 MB max)
- Row Level Security policies + `SECURITY DEFINER` helper functions + atomic lock RPCs (`claim_envelope_lock` / `release_envelope_lock`)

---

## 2. Deploy the `signing-api` Edge Function

From the repository root in PowerShell / Terminal:

```powershell
npx supabase login
npx supabase link --project-ref whgsolhymmnraavyqvii
npx supabase functions deploy signing-api --no-verify-jwt
```

> **Why `--no-verify-jwt`?**  
> The `signing-api` function handles CORS `OPTIONS` preflight requests and validates the caller's Supabase session token directly inside the function (`supabaseAdmin.auth.getUser(token)`).

---

## 3. Configure Hostinger Email (SMTP) Secrets

Set your Hostinger mailbox (`gp@ganetikacapital.com`) credentials as Supabase Edge Function secrets so notifications (`Action Required`, `Live Progress FYI`, `Reminders`, and `Executed Copy`) send automatically:

```powershell
npx supabase secrets set `
  SMTP_HOST="smtp.hostinger.com" `
  SMTP_PORT="465" `
  SMTP_USER="gp@ganetikacapital.com" `
  SMTP_PASS="YOUR_HOSTINGER_EMAIL_PASSWORD" `
  SMTP_FROM="Ganetika Capital Partners <gp@ganetikacapital.com>" `
  APP_URL="https://ganetikacapital.com"
```

*(Note: If you ever switch to Resend later, you can set `RESEND_API_KEY` instead. If neither SMTP nor Resend is set, agreements still work end-to-end and you can share direct signing links via **Copy Link** in `/portal/admin/`.)*

---

## 4. Deploy Frontend Changes to Vercel

Commit and push your changes to GitHub (or deploy via Vercel CLI):
- `.vercelignore` prevents `supabase/` from being published as static files on Vercel.
- Run `npm run build` before committing if you edit any Tailwind classes in the portal pages so `css/style.css` stays up to date.

---

## 5. Quick Smoke Test Checklist

1. Sign into `https://ganetikacapital.com/portal/admin/` using your admin Google account.
2. Open **Agreements & Signatures** → **+ New Agreement** (`/portal/admin/prepare/`).
3. Upload a PDF, toggle **In Order (Sequential)** or **Any Order (Parallel)**, add yourself (GP) and one or more LPs, drop color-coded placeholders (`Signature`, `Date Signed`, `Full Name`), and click **Send for Signatures** (or **Sign Now & Send**).
4. Open `/portal/sign/?id=<envelope_id>` as an unsigned LP:
   - Verify the **Signing Progress** sidebar shows who has signed and who is next.
   - Verify prior signers' signatures appear directly on the rendered PDF pages.
   - When it is the LP's turn, draw/type/upload a signature, check the ESIGN consent box, and click **Complete & Sign Document**.
5. Once all signers finish, download the executed PDF and confirm the appended **Certificate of Completion** page includes SHA-256 hashes and the full audit log.
