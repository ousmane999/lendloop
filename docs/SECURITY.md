# LendLoop — Security & Data Privacy

## 1. Defense-in-Depth Authorization

Client-side route guards (`src/proxy.ts`) and conditional buttons exist purely for UX. **Every Convex query and mutation—except `tools.listPublic`, which is intentionally public and strictly limited to `{ _id, name, category }`—enforces authentication and authorization independently** following the same four-step order:

1. **Validate arguments:** strict Convex runtime validators (`v.*`) plus bounded string length checks (`validateBoundedText` in `convex/lib/rules.ts`).
2. **Authenticate caller:** extract verified Clerk JWT identity via `ctx.auth.getUserIdentity()` (`requireIdentity` / `requireCurrentUser` in `convex/lib/auth.ts`). Caller identity, role, and `ownerId`/`borrowerId` **never** come from client arguments.
3. **Authorize on resource:** verify ownership (`assertToolOwner`, `assertLoanOwner`, `assertLoanBorrower`) or read `user.role === "admin"` directly from the Convex `users` table (`requireAdmin`).
4. **Act & audit:** perform the database write and append an immutable entry to `auditLogs`.

### Role Escalation Prevention

- `users.store` always initializes new profiles with `role: "user"` and `isTrustedLender: false`, ignoring any custom claims in client tokens and never overwriting an existing role.
- **No public Convex function can modify `role`.** The first administrator is promoted exclusively via `users.bootstrapAdmin`, declared as an `internalMutation` (`isInternal: true`, unreachable over Convex's public WebSocket/HTTP client API).

### Safe Error Handling

- User-facing business rejections throw `ConvexError` with explicit, non-sensitive messages, while unexpected internal exceptions are masked by Convex in production and mapped to a safe fallback by `src/lib/errors.ts`—preventing stack-trace leakage and silent failures alike.

---

## 2. Bidirectional HMAC-SHA256 Webhook Security

Communication between Convex and n8n is authenticated in **both directions** using distinct 32-byte secrets:

- **Convex → n8n:** signed with `CONVEX_TO_N8N_SECRET`
- **n8n → Convex:** signed with `N8N_TO_CONVEX_SECRET`

### Canonical Signature Specification (`convex/lib/hmac.ts`)

- **Headers:**
  - `x-ll-timestamp`: Unix epoch timestamp in integer seconds.
  - `x-ll-signature`: lowercase hex-encoded `HMAC-SHA256` digest.
- **Canonical signed payload:**
  ```text
  {timestamp}.{HTTP_METHOD_UPPERCASE}.{pathname}.{rawBody}
  ```
  _(For `GET /api/n8n/loans/overdue`, `rawBody` is the empty string `""`.)_
- **Raw-byte integrity:**
  - Convex reads `await request.text()` prior to `JSON.parse`.
  - n8n's Webhook node enables `rawBody: true` so signature verification runs over the exact incoming byte stream without JSON re-serialization drift.
- **Replay window:** Requests whose `|now - timestamp|` exceeds **300 seconds (5 minutes)** are rejected with `401 Unauthorized`.
- **Constant-time comparison:** Convex uses Web Crypto `crypto.subtle.verify("HMAC", ...)`; n8n computes the expected digest via the native **Crypto v2** node (backed by n8n's encrypted `Crypto` credentials store) and compares digests with `crypto.timingSafeEqual`.

---

## 3. n8n Encryption Key Isolation (`Code` Nodes vs Task Runner)

In `n8n/docker-compose.yml` (pinned to `docker.n8n.io/n8nio/n8n:3.7.6`), `Code` nodes are explicitly isolated from `N8N_ENCRYPTION_KEY`:

1. **`N8N_BLOCK_ENV_ACCESS_IN_NODE=true`:** Instructs n8n's `createEnvProviderState()` to pass an empty `env: {}` snapshot over IPC to the JavaScript Task Runner (`JsTaskRunner`), throwing `access to env vars denied` on any `$env.*` lookup.
2. **Sanitized child-process environment & VM sandbox:** Even in `internal` runner mode, n8n 3.7.6 spawns `JsTaskRunnerProcess` with an explicit `Object.create(null)` environment allowlist (`PATH`, `HOME`, `GENERIC_TIMEZONE`, `NODE_FUNCTION_ALLOW_BUILTIN`, `N8N_RUNNERS_*`) that **omits `N8N_ENCRYPTION_KEY`**, executes user JavaScript inside a hardened `node:vm` context without a global `process` binding, and restricts `NODE_FUNCTION_ALLOW_BUILTIN=crypto` so `require('process')` and `require('fs')` throw `Module '...' is disallowed`.
3. **Trade-off & production defense-in-depth:** Blocking `$env` means workflow JSONs cannot read `CONVEX_SITE_URL` from `$env` at runtime (they use the explicit constant `http://host.docker.internal:3211` locally, updated once when deploying against Convex Cloud). Furthermore, while `internal` task-runner mode isolates `vm` globals and child env vars inside one container, running `N8N_RUNNERS_MODE=external` in production moves `JsTaskRunner` into a separate container that never mounts `/home/node/.n8n` or `n8n/.env` at all (see [docs/PRODUCTION.md](./PRODUCTION.md)).

---

## 4. Data Minimization & Privacy

1. **Zero neighbor PII leakage in queries:**
   - `tools.listPublic` (anonymous visitors) returns strictly `{ _id, name, category }` for currently available tools.
   - All authenticated queries (`tools.list`, `loans.mine`, `loans.incoming`, `admin.allLoans`, `admin.listTools`, `admin.listUsers`) project users through `toPublicUserSummary`—**never** returning another user's `email` or `clerkId`.
2. **Minimized automation payloads:**
   - Outgoing `notify` webhooks and `GET /api/n8n/loans/overdue` items transmit only:
     - `recipient.firstName` (first token of display name—no full surname),
     - `recipient.email` (`string | null`),
     - `toolName`, `startDate`, `endDate`, loan `status`, and technical correlation IDs (`eventKey`, `loanId`).
   - Tool descriptions, `clerkId`, user roles, and borrowing histories are never sent to n8n.
3. **Email masking in simulated logs & bounded retention:**
   - Simulated console logs in `notify.json` and `overdue.json` mask recipient addresses (`a***@domain.tld`) so plaintext emails are never written to container stdout.
   - `n8n/docker-compose.yml` enables `EXECUTIONS_DATA_PRUNE=true` and `EXECUTIONS_DATA_MAX_AGE=72` (72 hours) to prevent indefinite accumulation of execution payloads.
4. **Secret hygiene:**
   - `.env*` files (except `.env.example` and `n8n/.env.example`) are git-ignored.
   - Exported workflow JSON files (`n8n/workflows/*.json`) reference generic credential placeholders (`lendloopConvexToN8nHmac`, `lendloopN8nToConvexHmac`) and are continuously audited by Vitest (`tests/phase6.automation-hmac.test.ts`) to ensure zero secrets or personal data ever enter Git.
