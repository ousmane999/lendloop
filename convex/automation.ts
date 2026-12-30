import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { todayUtc } from "./lib/dates";
import { createSignedHeaders } from "./lib/hmac";
import { recordAuditLog, TEXT_LIMITS } from "./lib/rules";
import { loanStatusValidator } from "./schema";

/**
 * Unconfirmed `reserved` leases expire after 5 minutes so an interrupted n8n run can be safely retried.
 */
export const RESERVATION_LEASE_MS = 5 * 60 * 1000;

/**
 * Increasing retry delays for outgoing Convex -> n8n notify webhooks (4 total attempts: initial + 3 retries).
 */
export const WEBHOOK_RETRY_DELAYS_MS = [15_000, 60_000, 240_000] as const;
export const MAX_WEBHOOK_ATTEMPTS = WEBHOOK_RETRY_DELAYS_MS.length + 1;

export function buildNotifyEventKey(loanId: Id<"loans">, status: Doc<"loans">["status"]): string {
  return `notify:${String(loanId)}:${status}`;
}

export function buildReminderEventKey(loanId: Id<"loans">, dateUtc: string): string {
  return `reminder:${String(loanId)}:${dateUtc}`;
}

/**
 * Data minimization helper: extracts ONLY the recipient's first name (never full name or clerkId).
 */
export function extractFirstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0];
  return first && first.length > 0 ? first : "Neighbor";
}

function boundErrorText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "Unknown automation failure.";
  }
  return trimmed.slice(0, TEXT_LIMITS.AUTOMATION_ERROR_MAX);
}

/**
 * Called inside loan mutations (`request`, `approve`, `decline`, `cancel`, `markReturned`).
 * Creates the event in `pending` state (distinct from n8n's `reserved` lease) and schedules webhook delivery.
 */
export async function enqueueLoanNotification(
  ctx: MutationCtx,
  params: {
    loanId: Id<"loans">;
    status: Doc<"loans">["status"];
  },
): Promise<string> {
  const eventKey = buildNotifyEventKey(params.loanId, params.status);

  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_eventKey", (q) => q.eq("eventKey", eventKey))
    .unique();

  if (existing?.status === "sent") {
    return eventKey;
  }

  if (!existing) {
    await ctx.db.insert("automationEvents", {
      eventKey,
      loanId: params.loanId,
      type: "notify",
      status: "pending",
      attempts: 0,
    });
  } else if (existing.status === "failed") {
    await ctx.db.patch(existing._id, {
      status: "pending",
      lastError: undefined,
    });
  }

  if (process.env.N8N_WEBHOOK_URL || process.env.CONVEX_CLOUD_URL) {
    await ctx.scheduler.runAfter(0, internal.automation.dispatchNotifyWebhook, {
      eventKey,
      loanId: params.loanId,
      loanStatus: params.status,
      attempt: 1,
    });
  }

  return eventKey;
}

/**
 * Reads minimized payload for an outgoing `notify` webhook.
 * Recipient rule:
 * - `pending` / `cancelled` -> notify tool owner (lender)
 * - `approved` / `declined` / `returned` -> notify borrower
 */
export const getMinimizedNotifyPayload = internalQuery({
  args: {
    eventKey: v.string(),
    loanId: v.id("loans"),
    loanStatus: loanStatusValidator,
  },
  handler: async (ctx, args) => {
    const [event, loan] = await Promise.all([
      ctx.db
        .query("automationEvents")
        .withIndex("by_eventKey", (q) => q.eq("eventKey", args.eventKey))
        .unique(),
      ctx.db.get(args.loanId),
    ]);

    if (!event || !loan) {
      return null;
    }

    const tool = await ctx.db.get(loan.toolId);
    const recipientUserId =
      args.loanStatus === "pending" || args.loanStatus === "cancelled"
        ? loan.ownerId
        : loan.borrowerId;
    const recipientDoc = await ctx.db.get(recipientUserId);

    if (!tool || !recipientDoc) {
      return null;
    }

    return {
      eventStatus: event.status,
      payload: {
        eventKey: args.eventKey,
        loanId: String(loan._id),
        type: "notify" as const,
        status: args.loanStatus,
        toolName: tool.name,
        startDate: loan.startDate,
        endDate: loan.endDate,
        recipient: {
          firstName: extractFirstName(recipientDoc.name),
          email: recipientDoc.email ?? null,
        },
      },
    };
  },
});

/**
 * Atomically reserves an automation event (`notify:...` or `reminder:...`) before n8n sends a message.
 * - Accepts `pending` events created by Convex, brand-new `reminder:...` keys, `failed` retries,
 *   or `reserved` leases whose 5-minute TTL has expired.
 * - Rejects (`shouldSend: false, duplicate: true`) if already `sent` or actively `reserved` within 5 minutes.
 */
export const reserveEvent = internalMutation({
  args: {
    eventKey: v.string(),
    type: v.union(v.literal("notify"), v.literal("reminder")),
    loanId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_eventKey", (q) => q.eq("eventKey", args.eventKey))
      .unique();

    if (existing) {
      if (existing.status === "sent") {
        return {
          shouldSend: false,
          duplicate: true,
          status: "sent" as const,
          attempts: existing.attempts,
        };
      }

      if (
        existing.status === "reserved" &&
        existing.reservedAt !== undefined &&
        now - existing.reservedAt < RESERVATION_LEASE_MS
      ) {
        return {
          shouldSend: false,
          duplicate: true,
          status: "reserved" as const,
          attempts: existing.attempts,
        };
      }

      const nextAttempts = existing.attempts + 1;
      await ctx.db.patch(existing._id, {
        status: "reserved",
        reservedAt: now,
        attempts: nextAttempts,
      });

      return {
        shouldSend: true,
        duplicate: false,
        status: "reserved" as const,
        attempts: nextAttempts,
      };
    }

    // New key (e.g. daily `reminder:{loanId}:{date}`): resolve optional loanId safely via ctx.db.normalizeId
    const normalizedLoanId = args.loanId ? ctx.db.normalizeId("loans", args.loanId) : null;

    await ctx.db.insert("automationEvents", {
      eventKey: args.eventKey,
      ...(normalizedLoanId ? { loanId: normalizedLoanId } : {}),
      type: args.type,
      status: "reserved",
      reservedAt: now,
      attempts: 1,
    });

    return {
      shouldSend: true,
      duplicate: false,
      status: "reserved" as const,
      attempts: 1,
    };
  },
});

/**
 * Confirms an automation event as `sent` or marks it `failed` from n8n.
 */
export const completeEvent = internalMutation({
  args: {
    eventKey: v.string(),
    outcome: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_eventKey", (q) => q.eq("eventKey", args.eventKey))
      .unique();

    if (!existing) {
      throw new Error(`Automation event '${args.eventKey}' not found. Reserve it first.`);
    }

    if (existing.status === "sent" && args.outcome === "sent") {
      return {
        eventKey: args.eventKey,
        status: "sent" as const,
        alreadySent: true,
      };
    }

    if (args.outcome === "sent") {
      await ctx.db.patch(existing._id, {
        status: "sent",
        sentAt: now,
        reservedAt: undefined,
        lastError: undefined,
      });

      await recordAuditLog(ctx, {
        action: `automation.${existing.type}.sent`,
        targetType: "automation",
        targetId: args.eventKey,
        at: now,
      });

      return {
        eventKey: args.eventKey,
        status: "sent" as const,
        alreadySent: false,
      };
    }

    const errorMessage = boundErrorText(args.error ?? "n8n reported delivery failure.");
    await ctx.db.patch(existing._id, {
      status: "failed",
      reservedAt: undefined,
      lastError: errorMessage,
    });

    await recordAuditLog(ctx, {
      action: `automation.${existing.type}.failed`,
      targetType: "automation",
      targetId: args.eventKey,
      at: now,
    });

    return {
      eventKey: args.eventKey,
      status: "failed" as const,
      alreadySent: false,
    };
  },
});

/**
 * Records a delivery attempt failure on Convex's outgoing webhook dispatcher.
 * Releases any stale `reserved` state back to `pending` when scheduling a retry, or marks `failed` once exhausted.
 */
export const recordWebhookAttemptFailure = internalMutation({
  args: {
    eventKey: v.string(),
    attempt: v.number(),
    error: v.string(),
    exhausted: v.boolean(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_eventKey", (q) => q.eq("eventKey", args.eventKey))
      .unique();

    if (!existing || existing.status === "sent") {
      return;
    }

    const boundedError = boundErrorText(args.error);
    const nextAttempts = Math.max(existing.attempts, args.attempt);

    await ctx.db.patch(existing._id, {
      status: args.exhausted ? "failed" : "pending",
      attempts: nextAttempts,
      reservedAt: undefined,
      lastError: boundedError,
    });

    if (args.exhausted) {
      await recordAuditLog(ctx, {
        action: "automation.webhook_exhausted",
        targetType: "automation",
        targetId: args.eventKey,
      });
    }
  },
});

/**
 * Returns minimized overdue loans (`status === "approved"` and `endDate < todayUtc`) for n8n's daily 08:00 UTC workflow.
 * Never exposes `clerkId`, full last name, or tool descriptions.
 */
export const listOverdueForReminder = internalQuery({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();

    const overdueLoans = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", today))
      .collect();

    const items = [];
    for (const loan of overdueLoans) {
      const eventKey = buildReminderEventKey(loan._id, today);
      const [tool, borrower, existingReminder] = await Promise.all([
        ctx.db.get(loan.toolId),
        ctx.db.get(loan.borrowerId),
        ctx.db
          .query("automationEvents")
          .withIndex("by_eventKey", (q) => q.eq("eventKey", eventKey))
          .unique(),
      ]);

      if (!tool || !borrower) {
        continue;
      }
      if (existingReminder?.status === "sent") {
        continue;
      }

      items.push({
        eventKey,
        loanId: String(loan._id),
        type: "reminder" as const,
        status: loan.status,
        toolName: tool.name,
        startDate: loan.startDate,
        endDate: loan.endDate,
        recipient: {
          firstName: extractFirstName(borrower.name),
          email: borrower.email ?? null,
        },
      });
    }

    return {
      today,
      loans: items,
    };
  },
});

/**
 * Records an unexpected n8n workflow error reported by the n8n `errors` workflow (`Error Trigger`).
 * Stored in `automationEvents` (`type: "error"`, `status: "failed"`) + `auditLogs` so admins see it on `/admin`.
 */
export const recordWorkflowError = internalMutation({
  args: {
    workflowName: v.string(),
    executionId: v.optional(v.string()),
    errorMessage: v.string(),
    loanId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const suffix = args.executionId?.trim() || String(now);
    const safeWorkflow = args.workflowName.trim().slice(0, 80) || "unknown-workflow";
    const eventKey = `error:${safeWorkflow}:${suffix}`;
    const message = boundErrorText(`[${safeWorkflow}] ${args.errorMessage}`);

    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_eventKey", (q) => q.eq("eventKey", eventKey))
      .unique();

    const normalizedLoanId = args.loanId ? ctx.db.normalizeId("loans", args.loanId) : null;

    if (existing) {
      await ctx.db.patch(existing._id, {
        status: "failed",
        attempts: existing.attempts + 1,
        lastError: message,
      });
    } else {
      await ctx.db.insert("automationEvents", {
        eventKey,
        ...(normalizedLoanId ? { loanId: normalizedLoanId } : {}),
        type: "error",
        status: "failed",
        attempts: 1,
        lastError: message,
      });
    }

    await recordAuditLog(ctx, {
      action: "automation.workflow_error",
      targetType: "automation",
      targetId: eventKey,
      at: now,
    });

    return { eventKey };
  },
});

/**
 * Outgoing signed webhook dispatcher (Convex -> n8n) with increasing backoff retries.
 * Because the n8n `notify` webhook responds ONLY after confirming `"sent"` (and returns HTTP 5xx/4xx on failure),
 * any network error, non-2xx HTTP status, or unconfirmed state triggers a retry until `MAX_WEBHOOK_ATTEMPTS`.
 */
export interface DispatchWebhookResult {
  skipped: boolean;
  delivered?: boolean;
  exhausted?: boolean;
  httpStatus?: number;
  responseBody?: string;
  reason?: string;
  error?: string;
}

export const dispatchNotifyWebhook = internalAction({
  args: {
    eventKey: v.string(),
    loanId: v.id("loans"),
    loanStatus: loanStatusValidator,
    attempt: v.number(),
  },
  handler: async (ctx, args): Promise<DispatchWebhookResult> => {
    const info = await ctx.runQuery(internal.automation.getMinimizedNotifyPayload, {
      eventKey: args.eventKey,
      loanId: args.loanId,
      loanStatus: args.loanStatus,
    });

    if (!info || info.eventStatus === "sent") {
      return { skipped: true };
    }

    const webhookUrl = process.env.N8N_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;

    if (!webhookUrl || !secret) {
      await ctx.runMutation(internal.automation.recordWebhookAttemptFailure, {
        eventKey: args.eventKey,
        attempt: args.attempt,
        error: "Missing N8N_WEBHOOK_URL or CONVEX_TO_N8N_SECRET in Convex deployment environment.",
        exhausted: true,
      });
      return { skipped: false, delivered: false, reason: "missing_env" };
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(webhookUrl);
    } catch {
      await ctx.runMutation(internal.automation.recordWebhookAttemptFailure, {
        eventKey: args.eventKey,
        attempt: args.attempt,
        error: "Invalid N8N_WEBHOOK_URL format.",
        exhausted: true,
      });
      return { skipped: false, delivered: false, reason: "invalid_url" };
    }

    const rawBody = JSON.stringify(info.payload);
    const signedHeaders = await createSignedHeaders(secret, {
      method: "POST",
      path: parsedUrl.pathname,
      rawBody,
    });

    let failureReason: string | null = null;
    let httpStatus: number | undefined;
    let responseBody: string | undefined;

    try {
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signedHeaders,
        },
        body: rawBody,
      });

      httpStatus = response.status;
      responseBody = (await response.text()).slice(0, 300);

      if (!response.ok) {
        failureReason = `n8n webhook returned HTTP ${response.status}${responseBody ? `: ${responseBody}` : ""}`;
      } else {
        // Double-check that n8n actually confirmed the event as `sent` before replying 200
        const afterCall = await ctx.runQuery(internal.automation.getMinimizedNotifyPayload, {
          eventKey: args.eventKey,
          loanId: args.loanId,
          loanStatus: args.loanStatus,
        });
        if (afterCall && afterCall.eventStatus !== "sent") {
          failureReason = `n8n replied HTTP ${response.status} without confirming event '${args.eventKey}' as sent (current status: ${afterCall.eventStatus}).`;
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failureReason = `Network error calling n8n webhook: ${message}`;
    }

    if (!failureReason) {
      return { skipped: false, delivered: true, httpStatus, responseBody };
    }

    const retryDelayMs = WEBHOOK_RETRY_DELAYS_MS[args.attempt - 1];
    const exhausted = retryDelayMs === undefined || args.attempt >= MAX_WEBHOOK_ATTEMPTS;

    await ctx.runMutation(internal.automation.recordWebhookAttemptFailure, {
      eventKey: args.eventKey,
      attempt: args.attempt,
      error: failureReason,
      exhausted,
    });

    if (!exhausted && retryDelayMs !== undefined) {
      await ctx.scheduler.runAfter(retryDelayMs, internal.automation.dispatchNotifyWebhook, {
        eventKey: args.eventKey,
        loanId: args.loanId,
        loanStatus: args.loanStatus,
        attempt: args.attempt + 1,
      });
    }

    return {
      skipped: false,
      delivered: false,
      exhausted,
      error: failureReason,
    };
  },
});
