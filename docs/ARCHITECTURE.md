# LendLoop — Architecture & Domain Design

## 1. Guiding Principle

LendLoop is structured with clear enterprise boundaries while keeping every layer proportional and easy to explain:

- **Frontend (`src/`):** presentation, keyboard-accessible native `<dialog>` interactions, and 4 explicit UI states (_loading, empty, error, success_) on every view.
- **Backend (`convex/`):** single source of truth for identity, authorization, transactional business invariants, audit logging, and webhook orchestration.
- **Automation (`n8n/`):** isolated `n8n:3.7.6` worker executing scheduled and event-driven notification workflows over HMAC-signed HTTP endpoints.

---

## 2. Component Interaction Flow

```mermaid
flowchart LR
  Browser["Browser (Next.js 16 UI)"]
  Clerk["Clerk Auth"]
  Convex["Convex Backend & DB"]
  N8N["n8n 3.7.6 Workflows (Docker)"]

  Browser <-->|"Sign-in & Session"| Clerk
  Browser <-->|"Queries & Mutations (Clerk JWT)"| Convex
  Clerk -->|"JWKS Token Verification"| Convex
  Convex -->|"POST /webhook/lendloop-notify (HMAC Secret A)"| N8N
  N8N -->|"Reserve / Complete / Overdue / Errors (HMAC Secret B)"| Convex
```

- **Isolation:** The browser never talks to n8n, and n8n never has direct database credentials—it can only call the 4 signed routes in `convex/http.ts`.
- **Single source of domain constants:** Tool categories (including `Kitchen` and `Camping`), conditions, and text length bounds are declared once in `convex/lib/toolConstants.ts` and shared by both `convex/schema.ts` validators and React forms.

---

## 3. Data Model (5 Tables, Computed State)

Neither tool availability nor loan overdue status is ever stored as a mutable column; both are **computed deterministically** from `loans` and the current UTC date (`YYYY-MM-DD`).

| Table              | Key Fields                                                                                  | Indexes                                                   | Design Notes                                                                                            |
| :----------------- | :------------------------------------------------------------------------------------------ | :-------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| `users`            | `clerkId`, `name`, `email?`, `role` (`user` \| `admin`), `isTrustedLender`                  | `by_clerkId`                                              | Created on sign-in with `role: "user"`. Promoted only via internal CLI mutation `users:bootstrapAdmin`. |
| `tools`            | `ownerId`, `name`, `category`, `condition`, `description`, `removedAt?`                     | `by_owner`, `by_category`                                 | Soft-deleted via `removedAt` to preserve loan history.                                                  |
| `loans`            | `toolId`, `ownerId`, `borrowerId`, `startDate`, `endDate`, `status`, `returnedAt?`          | `by_tool`, `by_owner`, `by_borrower`, `by_status_endDate` | UTC `YYYY-MM-DD` dates. `by_status_endDate` powers O(overdue) daily scans.                              |
| `automationEvents` | `eventKey`, `loanId?`, `type`, `status`, `attempts`, `reservedAt?`, `lastError?`, `sentAt?` | `by_eventKey`, `by_loan`                                  | Guarantees idempotency across webhook retries and daily cron runs.                                      |
| `auditLogs`        | `actorId?`, `action`, `targetType`, `targetId`, `at`                                        | `by_target`                                               | Append-only audit trail for tool, loan, admin, and automation mutations.                                |

---

## 4. Transactional Business Rules

1. **Loan Lifecycle State Machine (`convex/lib/rules.ts`):**
   - `pending` → `approved` or `declined` (tool owner only), or `cancelled` (borrower only).
   - `approved` → `returned` (tool owner only, and strictly when `loan.startDate <= todayUtc()`).
   - Terminal states (`declined`, `cancelled`, `returned`) reject any further transition.
2. **Computed Availability & Overdue Rules:**
   - **Overdue:** `loan.status === "approved" && loan.endDate < todayUtc()`.
   - **Unavailable:** A tool is unavailable if `removedAt !== undefined` **or** as soon as any `approved` (unreturned) loan has started (`loan.startDate <= todayUtc()`), **even when that loan is overdue**. It becomes available again only after `loans.markReturned`.
3. **Date & Overlap Invariants:**
   - Dates must be real calendar dates in `YYYY-MM-DD` UTC format (`2026-02-30` is rejected), with `startDate >= todayUtc()` and `endDate >= startDate`.
   - Self-borrowing (`tool.ownerId === borrower._id`) is rejected.
   - A single borrower cannot submit two overlapping `pending` requests on the same tool.
   - Two `approved` loans on the same tool can never overlap (`startA <= endB && startB <= endA`); checked **both** at `loans.request` and again atomically at `loans.approve`.
4. **Logical Removal Rules:**
   - **Owner removal (`tools.remove`):** blocked while any `approved` loan is unreturned; sets `removedAt` and automatically cancels `pending` requests.
   - **Admin removal (`admin.removeTool`):** sets `removedAt`, cancels `pending` requests, and leaves any active `approved` loan intact so the owner can still call `loans.markReturned` once the neighbor returns the physical tool.

---

## 5. Automation Lifecycle, Retries & Known Trade-Off

### Event State Machine (`automationEvents`)

- **Unique keys:** `notify:{loanId}:{status}` and `reminder:{loanId}:{YYYY-MM-DD}`.
- **`pending`:** Created atomically inside the loan mutation by Convex before webhook delivery.
- **`reserved`:** 5-minute lease acquired by n8n via `POST /api/n8n/events/reserve`. Concurrent or duplicate calls while `reserved` (within 5 min) or after `sent` receive `{ shouldSend: false, duplicate: true }`. If n8n crashes mid-flight, the lease expires after 5 minutes so a retry can reclaim it.
- **`sent` / `failed`:** Written by n8n via `POST /api/n8n/events/complete` (or by Convex after exhausting all 4 webhook attempts at `0s → +15s → +60s → +240s`).
- **Synchronous webhook contract:** The n8n `notify` webhook uses `responseMode: "responseNode"` and replies `200 OK` **only after** `complete` (`sent`) succeeds; any error returns HTTP `500` (triggering Convex's backoff retry) and invokes `LendLoop - Error Reporter` (`errors.json`), which logs the failure to `POST /api/n8n/errors` for display on `/admin`.
- **HTTP retries & non-blocking batch visibility in `overdue`:** All HTTP Request nodes in `overdue.json` and `errors.json` enable `retryOnFail` (`maxTries: 3`, `waitBetweenTries: 2000`). In `overdue.json`, per-item status writes (`POST Reminder Status to Convex`) continue across the entire batch so one failed write never blocks other neighbors' reminders, and a final `Assert All Status Writes Succeeded` node throws after the batch completes if any item failed—marking the execution in error and reporting it to `/api/n8n/errors` via `lendloopErrorsWf`.

### Known At-Least-Once Trade-Off (Interview Discussion Point)

If n8n successfully dispatches an email through an external SMTP/API provider and **crashes immediately before** calling `POST /api/n8n/events/complete`, the 5-minute reservation lease will eventually expire and Convex's retry will re-deliver the notification, resulting in a **duplicate email**.

- **Mitigation in production:** Pass `eventKey` (`notify:...` or `reminder:...`) as the transactional email provider's native `Idempotency-Key` header (supported by Resend, Postmark, Mailgun, etc.), closing the post-send crash window end-to-end.
