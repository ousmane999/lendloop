# LendLoop — Production Readiness Note

This document outlines the architecture and operational steps required to move LendLoop from a local/test setup to a resilient production deployment.

---

## 1. Environment Isolation & Secret Rotation

- **Separated environments:** Maintain three strictly isolated environments—**Development**, **Staging (Pre-production)**, and **Production**—each with its own Clerk instance, Convex deployment, n8n instance, and distinct cryptographic secrets.
- **Secret management:** Store Next.js secrets in the hosting platform's encrypted secret manager (e.g., Vercel Environment Variables), Convex secrets via `npx convex env set --prod`, and n8n secrets inside encrypted n8n Credentials backed by a KMS-generated `N8N_ENCRYPTION_KEY`.
- **Zero-downtime HMAC rotation:** Support a short dual-secret verification window (`PRIMARY` and `PREVIOUS` secret) in `verifySignedRequest` and n8n during scheduled 90-day rotations: deploy the new verification secret alongside the old one, switch the sender to sign with the new secret, verify traffic, then retire the old secret.

---

## 2. Transactional Email Provider with Native Idempotency

- Replace the simulated console logger in `notify.json` and `overdue.json` with a dedicated transactional email API (e.g., **Resend**, **Postmark**, or **AWS SES**).
- Configure SPF, DKIM, and DMARC records on the sending domain.
- **End-to-end idempotency:** Pass LendLoop's `eventKey` (`notify:{loanId}:{status}` or `reminder:{loanId}:{YYYY-MM-DD}`) in the email provider's `Idempotency-Key` header so that even if n8n crashes after sending the email but before calling `/api/n8n/events/complete`, the subsequent retry is deduplicated by the email provider.

---

## 3. n8n Production Hardening

- **Database & backups:** Replace n8n's default SQLite file with a managed **PostgreSQL** database (`DB_TYPE=postgresdb`), automated daily encrypted backups, and point-in-time recovery (PITR).
- **Task runners & scaling:** Run n8n task runners in external mode (`N8N_RUNNERS_MODE=external` with a shared `N8N_RUNNERS_AUTH_TOKEN`) for process isolation and memory safety.
- **Network & access control:**
  - Terminate **HTTPS (TLS 1.2+)** at a reverse proxy / load balancer.
  - Expose only `/webhook/lendloop-notify` publicly (or restrict it to Convex egress / mutual TLS), while placing the n8n Editor UI and `/rest/*` behind VPN / IP allowlisting and SSO + MFA.
- **Log retention:** Keep `EXECUTIONS_DATA_PRUNE=true`, set `EXECUTIONS_DATA_SAVE_ON_SUCCESS=none` once stable (saving full payloads only on errors, or redacting recipient emails after delivery).

---

## 4. Rate Limiting, Observability & Alerting

- **Rate limiting:**
  - Enforce per-user rate limits on Convex write mutations (`tools.create`, `loans.request`) to prevent spam or denial-of-wallet attacks.
  - Apply edge/WAF rate limiting in front of Next.js, `/webhook/lendloop-notify`, and Convex HTTP endpoints.
- **Monitoring & alerting:**
  - Integrate **Sentry** on Next.js (`src/components/ui/QueryErrorBoundary.tsx` & global error handlers) and configure **Convex Log Streams** to **Datadog** / Better Stack.
  - Trigger automated PagerDuty / Slack alerts whenever `automationEvents` records `status: "failed"` or `type: "error"` (already surfaced in real time on `/admin` → _Automation & Errors_) or when HTTP `401` signature failures spike (indicating secret drift or probing).

---

## 5. Data Retention & Deletion Policy

- **Account deletion:** Hook Clerk's `user.deleted` webhook (verified via Svix HMAC) to an internal Convex mutation that anonymizes the user's `name`, clears `email` and `clerkId`, soft-removes active listings (`removedAt`), cancels `pending` requests, and flags any unreturned `approved` loans for admin follow-up while preserving referential integrity.
- **Historical cleanup:** Run a scheduled Convex cron job to purge or anonymize `automationEvents` older than 90 days and archive `auditLogs` older than 1 year according to compliance policy.
