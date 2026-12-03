# UAT (test system): set-up and release flow

UAT is a second copy of Absel Global where changes are tested before they reach the live site. It runs the same code, from the `uat` branch, with **its own database, sandbox payments and no real client messages**.

```
feature branch ──PR──▶ uat ──(you test and approve on uat.abselglobal.com)──PR──▶ main ──▶ live (abselglobal.com)
```

- Nothing reaches `main` (live) until you approve it on UAT.
- **The live database is never used by UAT.** UAT refuses to start if `DATABASE_URL` points at a host listed in `BLOCKED_DB_HOSTS`.
- Live data (clients, passports, KYC, payments) is **never copied** to UAT. Test with made-up leads and clients.

## What `APP_ENV=uat` does
| Safeguard | Effect |
|---|---|
| Orange bar | "UAT · test system · not for real clients or real money" on every page (website, client area, back office) |
| Hidden from Google | every response sends `X-Robots-Tag: noindex`, and `/robots.txt` disallows everything |
| Live database blocked | start-up stops if `DATABASE_URL` matches `BLOCKED_DB_HOSTS` (pooled and direct Neon hosts both count), or if `BLOCKED_DB_HOSTS` is empty |
| Live payments blocked | start-up stops if `CYRAFA_API_URL` is not the QA URL or `B2BINPAY_API_URL` is not the sandbox |
| Live MT5 blocked | start-up stops on `MT5_MODE=api` unless `MT5_SERVER` is listed in `UAT_MT5_SERVERS` (a demo server) |

With `APP_ENV` empty (the live server) nothing changes: same pages, byte for byte (tested in `tools/uat-test.mjs`).

## One-time set-up (about 30 minutes)

### 1. UAT database (Neon, free)
1. Neon console → **New project** → name `absel-uat`, same region as live. **Not a branch of the live project**: a separate project.
2. Copy its connection string (direct, not pooled). This is the UAT `DATABASE_URL`.
3. Write down the **live** database host (from Render → live service → Environment → `DATABASE_URL`, the part after `@` and before `/`). Only the host goes into UAT's `BLOCKED_DB_HOSTS`; never copy the live password anywhere.

### 2. Render web service
Render → **New → Web Service** → this GitHub repository:
| Setting | Value |
|---|---|
| Name | `absel-uat` |
| Branch | **`uat`** |
| Region | same as live |
| Build command | *(empty, or `npm install`; there are no packages)* |
| Start command | `node server.js` |
| Instance type | Free to start (sleeps when unused; the first visit takes ~1 minute) |
| Instances | **1** (never more: data is held in memory) |
| Auto-deploy | On (every merge to `uat` redeploys UAT) |

**Environment** (Render → absel-uat → Environment). Generate new secrets; never reuse live ones.
```
APP_ENV=uat
NODE_ENV=production
TRUST_PROXY=1
CRM_PATH=<new random path, different from live>
SESSION_SECRET=<new 64+ random characters>
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<temporary, 10+ characters; remove after first sign-in>
DATABASE_URL=<UAT Neon connection string>
BLOCKED_DB_HOSTS=<live database host, e.g. ep-xxxx.region.aws.neon.tech>
CYRAFA_API_URL=https://merchant-visamaster-qa.cyrafa.com/api/v1/cp/psp/visa-master
CYRAFA_PARTNER_ID / CYRAFA_MERCHANT_ID / CYRAFA_PARTNER_SECRET = sandbox values
B2BINPAY_API_URL=https://v3.api-sandbox.b2binpay.com
B2BINPAY_API_KEY / B2BINPAY_API_SECRET / B2BINPAY_CALLBACK_SECRET = sandbox values
MT5_MODE=manual
```
Leave **empty** on UAT: `EMAIL_*`, `SMTP_*`, `WHATSAPP_*`, `META_*`, `GOOGLE_LEAD_KEY`, `TELEPHONY_*`. Messages are then logged as "skipped" and nobody receives anything. To see real emails, use a test inbox only (e.g. a separate SMTP account sending to your team).

The log must show `✔ UAT mode: live database, live payment URLs and live MT5 are blocked`. If it shows `✖ UAT safety check failed`, fix the setting it names.

### 3. Address and access (Cloudflare)
1. Render → absel-uat → Settings → **Custom Domains** → add `uat.abselglobal.com`; add the CNAME Render shows in Cloudflare DNS (proxied).
2. Cloudflare → **Zero Trust → Access → Applications → Add (self-hosted)** → `uat.abselglobal.com` → policy *Allow* → *Emails* = your team (free up to 50 users). Testers sign in with a one-time code by email. Clients and search engines can't open UAT.
3. Exception for payment callbacks: add a second Access application for `uat.abselglobal.com/webhooks/*` with policy **Bypass** (Everyone), so Cyrafa and B2BINPAY sandbox notifications reach UAT. They are verified by signature anyway.

### 4. Sandbox payment callbacks
- Cyrafa (QA panel): webhook `https://uat.abselglobal.com/webhooks/payments/cyrafa`
- B2BINPAY (sandbox): callback `https://uat.abselglobal.com/webhooks/payments/b2binpay`
- Back office on UAT → Client area settings → set the site URL to `https://uat.abselglobal.com`.

## Releasing a change
1. The change is made on a feature branch and a **pull request into `uat`** is opened. Tests run before it's opened.
2. Merge it; Render redeploys UAT automatically.
3. You test on `uat.abselglobal.com` (test leads, test clients, sandbox card / USDT deposits).
4. When you approve, a **pull request `uat` → `main`** is opened. Merging it deploys live.
5. If the change needs a new environment variable, it's listed in the pull request; add it to the live service **before** merging.
6. Changes that alter how data is stored are called out in the pull request with a backup step (Neon → Backup & restore, or `pg_dump`) before merging to `main`.

## Costs
- Free: Render free web service + Neon free project (both sleep when nobody is testing).
- Always-on: Render Starter ($7/month) + a paid database. Don't put an always-on UAT on Neon free: it never sleeps and runs out of free hours.
