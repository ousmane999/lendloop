# LendLoop

LendLoop is a neighborhood tool-lending board with automated loan status notifications and daily overdue reminders powered by **n8n**. Built with **Next.js 16**, **TypeScript (strict)**, **Clerk**, **Convex**, and **n8n 3.7.6**, it emphasizes defense-in-depth authorization, bidirectional cryptographic webhook verification, idempotent automation, and data minimization.

---

## 1. Scope & Roles

| Actor                       | Capabilities                                                                                                                                                                                        |
| :-------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Visitor**                 | View the name and category of currently available tools on `/`, then sign in                                                                                                                        |
| **User (`user`)**           | Publish, edit, and logically remove own tool listings; request loans; cancel own pending requests; approve, decline, and confirm returns on own tools                                               |
| **Administrator (`admin`)** | Remove any active listing (cancelling pending requests while keeping active loans returnable), inspect all platform loans, grant/revoke the **Trusted Lender** badge, and monitor automation errors |
| **n8n (System)**            | Deliver loan notifications and daily `08:00 UTC` overdue reminders, recording delivery outcomes back into Convex over signed HTTP endpoints                                                         |

**Intentionally Out of Scope:** payments/deposits, direct neighbor-to-neighbor messaging, geolocation/maps, tool photo uploads, and native mobile apps.

---

## 2. Architecture Overview

The browser **never** communicates directly with n8n, and n8n **never** accesses the database directly—only through dedicated HMAC-signed Convex HTTP endpoints.

- **Next.js 16 ↔ Clerk:** session authentication and route boundary protection (`src/proxy.ts`).
- **Next.js 16 ↔ Convex:** real-time queries and mutations authenticated with Clerk's JWT (`aud: "convex"`).
- **Clerk → Convex:** JWKS signature verification via `CLERK_JWT_ISSUER_DOMAIN` (`convex/auth.config.ts`).
- **Convex → n8n:** outgoing `POST` webhook signed with `CONVEX_TO_N8N_SECRET`, retried with exponential backoff (`15s → 60s → 240s`).
- **n8n → Convex:** incoming `GET` / `POST` HTTP calls signed with a separate directional secret (`N8N_TO_CONVEX_SECRET`) and automatic HTTP retries on transient network errors.

Detailed documentation:

- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Data model, calculated availability/overdue rules, state machines, and trade-offs.
- [docs/SECURITY.md](./docs/SECURITY.md) — Authorization model, bidirectional HMAC specification, task-runner env isolation, and data minimization.
- [docs/PRODUCTION.md](./docs/PRODUCTION.md) — Production readiness roadmap (environments, secret rotation, email provider idempotency, n8n hardening, monitoring, and retention).

---

## 3. Repository Structure

```text
lendloop/
├── src/
│   ├── app/
│   │   ├── (public)/page.tsx         # Public landing page & available tools directory
│   │   ├── (app)/layout.tsx          # Authenticated shell, responsive nav & profile sync
│   │   ├── (app)/tools/              # Filterable neighborhood catalog & loan request modal
│   │   ├── (app)/my-listings/        # Create, edit, and remove own tool listings
│   │   ├── (app)/my-requests/        # Outgoing loan requests & pending cancellation
│   │   ├── (app)/incoming/           # Approve, decline, and confirm physical returns
│   │   ├── (app)/admin/              # Admin moderation, Trusted Lenders & automation health
│   │   └── layout.tsx                # Root ClerkProvider & ConvexClientProvider
│   ├── features/{tools,loans,admin}/ # Domain UI components (native accessible <dialog>)
│   ├── components/{providers,ui}/    # Error boundaries, loading/empty/alert states
│   ├── lib/errors.ts                 # Clean ConvexError extraction for user feedback
│   └── proxy.ts                      # Next.js 16 route protection (Clerk)
├── convex/
│   ├── schema.ts                     # 5 tables & indexes (users, tools, loans, automationEvents, auditLogs)
│   ├── auth.config.ts                # Clerk JWT issuer verification
│   ├── users.ts                      # Profile sync & internal-only users:bootstrapAdmin
│   ├── tools.ts                      # Public & authenticated tool queries/mutations
│   ├── loans.ts                      # Loan lifecycle mutations & projections
│   ├── admin.ts                      # Admin moderation & automation error queries
│   ├── automation.ts                 # Event leases, retries, overdue query & error log
│   ├── http.ts                       # HMAC-verified HTTP endpoints for n8n
│   └── lib/{auth,dates,hmac,rules,toolConstants}.ts
├── n8n/
│   ├── workflows/{notify,overdue,errors}.json # Secret-free n8n v3.7.6 workflow exports
│   ├── docker-compose.yml            # Pinned n8n:3.7.6 container (env-isolated, 72h pruning)
│   └── .env.example                  # Template for N8N_ENCRYPTION_KEY
├── tests/                            # Vitest + convex-test suites (roles, dates, overlaps, HMAC, idempotence)
├── docs/{ARCHITECTURE,SECURITY,PRODUCTION}.md
├── .github/workflows/ci.yml          # Automated Prettier, ESLint, TypeScript, Vitest & Next.js build
└── .env.example
```

---

## 4. Environment Variables

Never commit real secrets to Git. Copy `.env.example` to `.env.local` (for Next.js) and `n8n/.env.example` to `n8n/.env` (for local Docker n8n).

| Location                           | Variable                            | Purpose                                                                                      |
| :--------------------------------- | :---------------------------------- | :------------------------------------------------------------------------------------------- |
| **Next.js** (`.env.local`)         | `NEXT_PUBLIC_CONVEX_URL`            | Convex client WebSocket/HTTP URL (auto-populated by `npx convex dev`)                        |
| **Next.js** (`.env.local`)         | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk frontend publishable key (`pk_test_...`)                                               |
| **Next.js** (`.env.local`)         | `CLERK_SECRET_KEY`                  | Clerk backend secret key (`sk_test_...`)                                                     |
| **Convex** (`npx convex env set`)  | `CLERK_JWT_ISSUER_DOMAIN`           | Clerk Frontend API / Issuer URL (`https://<subdomain>.clerk.accounts.dev`)                   |
| **Convex** (`npx convex env set`)  | `N8N_WEBHOOK_URL`                   | Full URL to n8n's `notify` webhook (`http://127.0.0.1:5678/webhook/lendloop-notify` locally) |
| **Convex** (`npx convex env set`)  | `CONVEX_TO_N8N_SECRET`              | 32-byte hex HMAC secret signing outgoing `Convex → n8n` webhooks                             |
| **Convex** (`npx convex env set`)  | `N8N_TO_CONVEX_SECRET`              | Distinct 32-byte hex HMAC secret verifying incoming `n8n → Convex` requests                  |
| **n8n** (`n8n/.env` & Credentials) | `N8N_ENCRYPTION_KEY`                | 32-byte hex key encrypting n8n's SQLite credential store at rest                             |

_(Note: To block `Code` nodes from reading `N8N_ENCRYPTION_KEY`, `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` is enforced in `n8n/docker-compose.yml`. The exported workflows default `convexBaseUrl` to `http://host.docker.internal:3211` for local Docker→Convex HTTP actions; if pointing n8n at Convex Cloud, replace that constant with `https://<your-deployment>.convex.site`.)_

---

## 5. Getting Started (Zero-to-Working Setup)

### Prerequisites

- **Node.js** `>= 22` and **npm**
- **Docker Desktop** (for running `n8n:3.7.6` locally)
- A free **Clerk** application ([dashboard.clerk.com](https://dashboard.clerk.com))

### Step 1 — Clone & install dependencies

```bash
git clone https://github.com/ousmane999/lendloop.git
cd lendloop
npm ci
```

### Step 2 — Configure Clerk & `.env.local`

1. Create a Clerk application and enable the **official Convex integration** at [dashboard.clerk.com/apps/setup/convex](https://dashboard.clerk.com/apps/setup/convex) (this injects `aud: "convex"` into session tokens). Copy your **Issuer / Frontend API URL** (`https://<your-app>.clerk.accounts.dev`).
2. _(Optional, for email address delivery to n8n)_ In Clerk Dashboard → **Configure → Sessions → Customize session token**, include `{"email": "{{user.primary_email_address}}"}`. LendLoop handles missing email claims gracefully if omitted.
3. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`:
   ```bash
   cp .env.example .env.local
   ```

### Step 3 — Start Convex & set Convex environment variables

1. Initialize Convex (works out-of-the-box in local mode on `127.0.0.1:3210` / HTTP actions on `127.0.0.1:3211`, or run `npx convex login` first for Convex Cloud):
   ```bash
   npx convex dev --once
   ```
   _(The first run populates `NEXT_PUBLIC_CONVEX_URL` in `.env.local` and prompts for `CLERK_JWT_ISSUER_DOMAIN`.)_
2. Generate two distinct HMAC secrets and configure Convex:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
   npx convex env set N8N_WEBHOOK_URL http://127.0.0.1:5678/webhook/lendloop-notify
   npx convex env set CONVEX_TO_N8N_SECRET "$(openssl rand -hex 32)"
   npx convex env set N8N_TO_CONVEX_SECRET "$(openssl rand -hex 32)"
   ```
   _(To retrieve the two generated HMAC secrets locally before pasting them into n8n's encrypted credentials in Step 5, run `npx convex env get CONVEX_TO_N8N_SECRET` and `npx convex env get N8N_TO_CONVEX_SECRET` in your own terminal—**never share or commit these values**. Note: if using **Convex Cloud** instead of local Convex, Convex Cloud cannot reach `127.0.0.1` directly—use an HTTPS tunnel such as Cloudflare Tunnel / ngrok for `N8N_WEBHOOK_URL`, or use n8n Cloud.)_
3. Start the Convex dev watcher in Terminal 1:
   ```bash
   npx convex dev
   ```

### Step 4 — Start Next.js & promote the first Administrator

1. Start Next.js in Terminal 2:
   ```bash
   npm run dev
   ```
2. Open [http://localhost:3000](http://localhost:3000), sign up, and visit `/tools` once so `users.store` creates your profile with role `user`.
3. Promote your account to `admin` via the internal CLI mutation (no public endpoint can grant admin rights):
   ```bash
   npx convex data users
   npx convex run users:bootstrapAdmin '{"clerkId":"user_YOUR_CLERK_ID"}'
   ```

### Step 5 — Start n8n & activate the 3 workflows

1. Create `n8n/.env` with a fresh encryption key and start the pinned `n8n:3.7.6` container:
   ```bash
   cp n8n/.env.example n8n/.env
   # Replace N8N_ENCRYPTION_KEY in n8n/.env with the output of: openssl rand -hex 32
   docker compose -f n8n/docker-compose.yml up -d
   ```
2. Open [http://127.0.0.1:5678](http://127.0.0.1:5678) and complete the local owner setup screen.
3. In the n8n UI (**Credentials → Add Credential → Crypto**), create two `Crypto` credentials:
   - **`LendLoop Convex -> n8n HMAC`**: paste your `CONVEX_TO_N8N_SECRET` into **Hmac Secret**.
   - **`LendLoop n8n -> Convex HMAC`**: paste your `N8N_TO_CONVEX_SECRET` into **Hmac Secret**.
4. Import the 3 workflows from the read-only `/workflows/` mount:
   ```bash
   docker exec lendloop-n8n n8n import:workflow --separate --input=/workflows/
   ```
5. Open each imported workflow (`LendLoop - Error Reporter`, `LendLoop - Loan Status Notifications`, `LendLoop - Daily Overdue Reminders`), bind the matching `Crypto` credential on the Crypto nodes, verify in **Workflow Settings** that **Error Workflow** is linked to `LendLoop - Error Reporter` (`lendloopErrorsWf`), and click **Publish / Active**.

---

## 6. Security & Data Minimization Highlights

- **Server-enforced authorization:** Every Convex query and mutation—except `tools.listPublic`, which is intentionally public and strictly limited to `{ _id, name, category }`—validates arguments, authenticates the caller via `ctx.auth.getUserIdentity()`, and verifies resource ownership or `admin` role in Convex (`convex/lib/auth.ts`). UI controls only hide buttons for convenience.
- **Bidirectional HMAC-SHA256 & replay protection:** Requests in both directions carry `x-ll-timestamp` and `x-ll-signature` over `timestamp.METHOD.path.rawBody`, verified in constant time with a strict ±5-minute window and distinct directional secrets.
- **Task-runner secret isolation:** `n8n/docker-compose.yml` pins `docker.n8n.io/n8nio/n8n:3.7.6`, sets `N8N_BLOCK_ENV_ACCESS_IN_NODE=true`, and restricts built-in modules to `crypto`, preventing `Code` nodes from reading `N8N_ENCRYPTION_KEY`.
- **Idempotent leases & retries:** Loan events start as `pending` in Convex, transition to `reserved` (5-minute expiring lease) when claimed by n8n, and finalize as `sent` or `failed`. Replaying any webhook or running the overdue schedule multiple times on the same day never produces duplicate notifications.
- **Data minimization & log masking:**
  - `tools.listPublic` returns strictly `{ _id, name, category }`.
  - Authenticated queries project neighbors via `toPublicUserSummary` (`{ _id, name, isTrustedLender }`)—**never** exposing another user's `email` or `clerkId`.
  - Payloads sent to n8n contain only `firstName`, `email` (`string | null`), `toolName`, `startDate`, `endDate`, and loan `status`.
  - Simulated delivery logs in `notify.json` and `overdue.json` mask email addresses (`a***@domain.tld`), and n8n automatically prunes execution history after 72 hours.

---

## 7. Quality Checks & Automated Tests

The CI pipeline (`.github/workflows/ci.yml`) runs on every push and pull request:

```bash
npm run format:check   # Prettier formatting check
npm run lint           # ESLint (Next.js core-web-vitals + TypeScript)
npm run typecheck      # next typegen && tsc --noEmit (strict + noUncheckedIndexedAccess)
npm run test           # Vitest + convex-test (41 tests: RBAC, dates/overlaps, HMAC, idempotence, n8n exports)
npm run build          # Production Next.js 16 build
```

---

## 8. Use of AI

The application code, n8n workflow definitions, automated tests, and documentation in this repository were generated with AI coding assistants:

- **Google Antigravity:** generated the Next.js 16 frontend, Convex schema and backend functions, HMAC-SHA256 verification, n8n v3.7.6 workflow JSONs, Vitest/`convex-test` suites, and technical documentation, as well as running local CLI checks and importing/wiring the local Docker n8n workflows.
- **Claude:** assisted with architectural planning, security/edge-case review between phases, and prompt formulation to refine requirements and catch defects before commits.
- **What I did personally:** set up the Clerk application (with its Convex integration), the GitHub repository, and the local Convex and Docker/n8n environments; generated and entered all API keys, `N8N_ENCRYPTION_KEY`, and HMAC secrets (including creating the `Crypto` credentials in the n8n UI) privately outside AI chats; coordinated the phase-by-phase workflow between Claude and Antigravity; and manually tested the multi-account browser flows, CLI admin bootstrap (`users:bootstrapAdmin`), and local n8n UI.
