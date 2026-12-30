import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { doDateRangesOverlap, todayUtc } from "./dates";
import { TOOL_LIMITS } from "./toolConstants";

type DbReadCtx = Pick<QueryCtx, "db">;
type DbWriteCtx = Pick<MutationCtx, "db">;

export const TEXT_LIMITS = {
  USER_NAME_MAX: 100,
  USER_EMAIL_MAX: 254,
  TOOL_NAME_MAX: TOOL_LIMITS.NAME_MAX,
  TOOL_DESCRIPTION_MAX: TOOL_LIMITS.DESCRIPTION_MAX,
  AUTOMATION_ERROR_MAX: 500,
} as const;

const EMAIL_BASIC_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Trims a text field, checks maximum length, and optionally requires it to be non-empty.
 */
export function validateBoundedText(
  rawValue: string,
  fieldLabel: string,
  options: { minLength?: number; maxLength: number },
): string {
  const trimmed = rawValue.trim();
  const minLength = options.minLength ?? 1;

  if (trimmed.length < minLength) {
    throw new ConvexError(
      `Invalid ${fieldLabel}: must contain at least ${minLength} character(s).`,
    );
  }
  if (trimmed.length > options.maxLength) {
    throw new ConvexError(
      `Invalid ${fieldLabel}: must not exceed ${options.maxLength} characters (received ${trimmed.length}).`,
    );
  }
  return trimmed;
}

/**
 * Normalizes an optional email string from Clerk JWT claims.
 * Returns undefined if missing/blank so missing email claims never crash user sync,
 * while validating length and basic format when present.
 */
export function normalizeOptionalEmail(rawEmail: string | undefined | null): string | undefined {
  if (!rawEmail) {
    return undefined;
  }
  const normalized = rawEmail.trim().toLowerCase();
  if (normalized.length === 0) {
    return undefined;
  }
  if (normalized.length > TEXT_LIMITS.USER_EMAIL_MAX || !EMAIL_BASIC_REGEX.test(normalized)) {
    return undefined;
  }
  return normalized;
}

/**
 * Prevents a user from borrowing their own tool.
 */
export function assertNotOwnTool(toolOwnerId: Id<"users">, borrowerId: Id<"users">): void {
  if (toolOwnerId === borrowerId) {
    throw new ConvexError("Invalid loan request: you cannot borrow your own tool.");
  }
}

/**
 * Computes whether a tool is currently available right now (on `today` UTC).
 * Business rule:
 * - A removed tool (`removedAt !== undefined`) is never available.
 * - A tool is unavailable as soon as ANY `approved` (unreturned) loan has started (`loan.startDate <= today`),
 *   EVEN IF `loan.endDate < today` (i.e. overdue and still in the borrower's hands).
 */
export function computeIsToolAvailable(
  tool: Pick<Doc<"tools">, "removedAt">,
  toolLoans: ReadonlyArray<Pick<Doc<"loans">, "status" | "startDate" | "endDate">>,
  today: string = todayUtc(),
): boolean {
  if (tool.removedAt !== undefined) {
    return false;
  }

  for (const loan of toolLoans) {
    if (loan.status === "approved" && loan.startDate <= today) {
      return false;
    }
  }

  return true;
}

/**
 * Queries Convex and rejects if an existing `approved` loan on the same tool overlaps [startDate, endDate]
 * OR is overdue and still unreturned when requesting an immediate loan starting today.
 * Must be called both when requesting a loan and when approving a pending loan.
 */
export async function assertNoApprovedLoanOverlap(
  ctx: DbReadCtx,
  toolId: Id<"tools">,
  startDate: string,
  endDate: string,
  options?: { excludeLoanId?: Id<"loans">; today?: string },
): Promise<void> {
  const today = options?.today ?? todayUtc();
  const existingLoans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();

  for (const loan of existingLoans) {
    if (options?.excludeLoanId && loan._id === options.excludeLoanId) {
      continue;
    }
    if (loan.status !== "approved") {
      continue;
    }

    // Standard calendar range overlap between two approved loans
    if (doDateRangesOverlap(startDate, endDate, loan.startDate, loan.endDate)) {
      throw new ConvexError(
        `Date conflict: this tool already has an approved loan from ${loan.startDate} to ${loan.endDate}.`,
      );
    }

    // Overdue unreturned protection: if the tool is currently overdue (endDate < today) and still approved,
    // any loan starting today is blocked because the physical tool has not been returned yet.
    if (loan.endDate < today && startDate <= today) {
      throw new ConvexError("Tool unavailable: an overdue loan has not been returned yet.");
    }
  }
}

/**
 * Prevents a single borrower from submitting two overlapping `pending` requests on the same tool.
 * Different borrowers can still submit competing pending requests (resolved when the owner approves one).
 */
export async function assertNoBorrowerPendingOverlap(
  ctx: DbReadCtx,
  toolId: Id<"tools">,
  borrowerId: Id<"users">,
  startDate: string,
  endDate: string,
): Promise<void> {
  const existingLoans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();

  for (const loan of existingLoans) {
    if (loan.borrowerId !== borrowerId || loan.status !== "pending") {
      continue;
    }

    if (doDateRangesOverlap(startDate, endDate, loan.startDate, loan.endDate)) {
      throw new ConvexError(
        `Duplicate request: you already have a pending request on this tool from ${loan.startDate} to ${loan.endDate}.`,
      );
    }
  }
}

const ALLOWED_LOAN_TRANSITIONS: Record<
  Doc<"loans">["status"],
  ReadonlyArray<Doc<"loans">["status"]>
> = {
  pending: ["approved", "declined", "cancelled"],
  approved: ["returned"],
  declined: [],
  cancelled: [],
  returned: [],
};

/**
 * Validates loan lifecycle transitions:
 * - pending -> approved | declined | cancelled
 * - approved -> returned
 * All terminal states reject further transitions.
 */
export function assertAllowedLoanTransition(
  currentStatus: Doc<"loans">["status"],
  nextStatus: Doc<"loans">["status"],
): void {
  const allowed = ALLOWED_LOAN_TRANSITIONS[currentStatus];
  if (!allowed.includes(nextStatus)) {
    throw new ConvexError(
      `Invalid loan status transition: cannot move loan from '${currentStatus}' to '${nextStatus}'.`,
    );
  }
}

/**
 * Owner removal check: a tool owner cannot remove a tool while an approved loan has not been returned yet.
 * (Admins have a separate moderation override that still keeps the approved loan returnable.)
 */
export async function assertOwnerCanRemoveTool(ctx: DbReadCtx, toolId: Id<"tools">): Promise<void> {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();

  const hasActiveApprovedLoan = loans.some((loan) => loan.status === "approved");
  if (hasActiveApprovedLoan) {
    throw new ConvexError(
      "Cannot remove tool: an approved loan is still active and has not been marked returned.",
    );
  }
}

/**
 * Cancels all pending loan requests for a tool when the tool is logically removed (by owner or admin).
 * Approved loans are intentionally untouched so the lender can still confirm physical return (`markReturned`).
 */
export async function cancelPendingLoansForRemovedTool(
  ctx: DbWriteCtx,
  toolId: Id<"tools">,
): Promise<number> {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();

  let cancelledCount = 0;
  for (const loan of loans) {
    if (loan.status === "pending") {
      await ctx.db.patch(loan._id, { status: "cancelled" });
      cancelledCount += 1;
    }
  }
  return cancelledCount;
}

/**
 * Appends an immutable audit log entry for security-sensitive mutations.
 */
export async function recordAuditLog(
  ctx: DbWriteCtx,
  entry: {
    actorId?: Id<"users">;
    action: string;
    targetType: Doc<"auditLogs">["targetType"];
    targetId: string;
    at?: number;
  },
): Promise<Id<"auditLogs">> {
  return await ctx.db.insert("auditLogs", {
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    at: entry.at ?? Date.now(),
  });
}
