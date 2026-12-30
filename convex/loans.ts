import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { enqueueLoanNotification } from "./automation";
import {
  assertLoanBorrower,
  assertLoanOwner,
  requireCurrentUser,
  toPublicUserSummary,
  type PublicUserSummary,
} from "./lib/auth";
import { isLoanOverdue, todayUtc, validateLoanDateRange } from "./lib/dates";
import {
  assertAllowedLoanTransition,
  assertNoApprovedLoanOverlap,
  assertNoBorrowerPendingOverlap,
  assertNotOwnTool,
  recordAuditLog,
} from "./lib/rules";

export interface LoanViewItem {
  _id: Doc<"loans">["_id"];
  startDate: string;
  endDate: string;
  status: Doc<"loans">["status"];
  isOverdue: boolean;
  returnedAt: number | null;
  tool: {
    _id: Doc<"tools">["_id"];
    name: string;
    category: Doc<"tools">["category"];
    isRemoved: boolean;
  };
  owner: PublicUserSummary;
  borrower: PublicUserSummary;
  lastAutomationSummary: {
    type: Doc<"automationEvents">["type"];
    status: Doc<"automationEvents">["status"];
    sentAt: number | null;
  } | null;
}

export async function formatLoanViewItem(
  ctx: QueryCtx,
  loan: Doc<"loans">,
  today: string,
): Promise<LoanViewItem | null> {
  const [toolDoc, ownerDoc, borrowerDoc, events] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.ownerId),
    ctx.db.get(loan.borrowerId),
    ctx.db
      .query("automationEvents")
      .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
      .collect(),
  ]);

  if (!toolDoc || !ownerDoc || !borrowerDoc) {
    return null;
  }

  const latestEvent =
    events.length > 0
      ? events.reduce((latest, current) =>
          (current.sentAt ?? current._creationTime) >= (latest.sentAt ?? latest._creationTime)
            ? current
            : latest,
        )
      : null;

  return {
    _id: loan._id,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    isOverdue: isLoanOverdue(loan.status, loan.endDate, today),
    returnedAt: loan.returnedAt ?? null,
    tool: {
      _id: toolDoc._id,
      name: toolDoc.name,
      category: toolDoc.category,
      isRemoved: toolDoc.removedAt !== undefined,
    },
    owner: toPublicUserSummary(ownerDoc),
    borrower: toPublicUserSummary(borrowerDoc),
    lastAutomationSummary: latestEvent
      ? {
          type: latestEvent.type,
          status: latestEvent.status,
          sentAt: latestEvent.sentAt ?? null,
        }
      : null,
  };
}

/**
 * Requests a loan on an active tool.
 * Rules:
 * - Borrower comes strictly from the Clerk JWT.
 * - Cannot borrow a removed tool or one's own tool.
 * - `startDate` >= today UTC and `endDate` >= `startDate` (YYYY-MM-DD).
 * - Cannot overlap an existing `approved` loan (nor borrow today if an overdue loan is unreturned).
 */
export const request = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
  },
  handler: async (ctx, args) => {
    const today = todayUtc();
    validateLoanDateRange(args.startDate, args.endDate, today);

    const borrower = await requireCurrentUser(ctx);
    const tool = await ctx.db.get(args.toolId);

    if (!tool || tool.removedAt !== undefined) {
      throw new ConvexError("Tool not found or is no longer available for borrowing.");
    }

    assertNotOwnTool(tool.ownerId, borrower._id);
    await assertNoApprovedLoanOverlap(ctx, tool._id, args.startDate, args.endDate, { today });
    await assertNoBorrowerPendingOverlap(ctx, tool._id, borrower._id, args.startDate, args.endDate);

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: borrower._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
    });

    await recordAuditLog(ctx, {
      actorId: borrower._id,
      action: "loan.request",
      targetType: "loan",
      targetId: String(loanId),
    });

    await enqueueLoanNotification(ctx, {
      loanId,
      status: "pending",
    });

    return loanId;
  },
});

/**
 * Approves a pending loan request (tool owner only).
 * Re-verifies date overlap against all `approved` loans on the tool at approval time.
 */
export const approve = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const caller = await requireCurrentUser(ctx);
    const loan = await ctx.db.get(args.loanId);

    if (!loan) {
      throw new ConvexError("Loan not found.");
    }

    assertLoanOwner(loan, caller);
    assertAllowedLoanTransition(loan.status, "approved");

    const tool = await ctx.db.get(loan.toolId);
    if (!tool || tool.removedAt !== undefined) {
      throw new ConvexError("Cannot approve loan: the tool listing has been removed.");
    }

    await assertNoApprovedLoanOverlap(ctx, loan.toolId, loan.startDate, loan.endDate, {
      excludeLoanId: loan._id,
      today: todayUtc(),
    });

    await ctx.db.patch(loan._id, { status: "approved" });

    await recordAuditLog(ctx, {
      actorId: caller._id,
      action: "loan.approve",
      targetType: "loan",
      targetId: String(loan._id),
    });

    await enqueueLoanNotification(ctx, {
      loanId: loan._id,
      status: "approved",
    });

    return loan._id;
  },
});

/**
 * Declines a pending loan request (tool owner only).
 */
export const decline = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const caller = await requireCurrentUser(ctx);
    const loan = await ctx.db.get(args.loanId);

    if (!loan) {
      throw new ConvexError("Loan not found.");
    }

    assertLoanOwner(loan, caller);
    assertAllowedLoanTransition(loan.status, "declined");

    await ctx.db.patch(loan._id, { status: "declined" });

    await recordAuditLog(ctx, {
      actorId: caller._id,
      action: "loan.decline",
      targetType: "loan",
      targetId: String(loan._id),
    });

    await enqueueLoanNotification(ctx, {
      loanId: loan._id,
      status: "declined",
    });

    return loan._id;
  },
});

/**
 * Confirms the physical return of an approved loan (tool owner only).
 * Rules:
 * - Loan must have started (`loan.startDate <= todayUtc()`): a future approved loan cannot be marked returned early.
 * - Intentionally succeeds EVEN IF an administrator logically removed the tool while the loan was out.
 */
export const markReturned = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const caller = await requireCurrentUser(ctx);
    const loan = await ctx.db.get(args.loanId);

    if (!loan) {
      throw new ConvexError("Loan not found.");
    }

    assertLoanOwner(loan, caller);
    assertAllowedLoanTransition(loan.status, "returned");

    const today = todayUtc();
    if (loan.startDate > today) {
      throw new ConvexError(`Cannot mark loan returned before its start date (${loan.startDate}).`);
    }

    const now = Date.now();
    await ctx.db.patch(loan._id, {
      status: "returned",
      returnedAt: now,
    });

    await recordAuditLog(ctx, {
      actorId: caller._id,
      action: "loan.mark_returned",
      targetType: "loan",
      targetId: String(loan._id),
      at: now,
    });

    await enqueueLoanNotification(ctx, {
      loanId: loan._id,
      status: "returned",
    });

    return loan._id;
  },
});

/**
 * Cancels a pending loan request (borrower only, strictly when status === "pending").
 */
export const cancel = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const caller = await requireCurrentUser(ctx);
    const loan = await ctx.db.get(args.loanId);

    if (!loan) {
      throw new ConvexError("Loan not found.");
    }

    assertLoanBorrower(loan, caller);
    assertAllowedLoanTransition(loan.status, "cancelled");

    await ctx.db.patch(loan._id, { status: "cancelled" });

    await recordAuditLog(ctx, {
      actorId: caller._id,
      action: "loan.cancel",
      targetType: "loan",
      targetId: String(loan._id),
    });

    await enqueueLoanNotification(ctx, {
      loanId: loan._id,
      status: "cancelled",
    });

    return loan._id;
  },
});

/**
 * Lists outgoing loan requests where the caller is the borrower (`borrowerId === caller._id`).
 * Never exposes owner's email or clerkId.
 */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const caller = await requireCurrentUser(ctx);
    const today = todayUtc();

    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", caller._id))
      .order("desc")
      .collect();

    const items: LoanViewItem[] = [];
    for (const loan of loans) {
      const formatted = await formatLoanViewItem(ctx, loan, today);
      if (formatted) {
        items.push(formatted);
      }
    }
    return items;
  },
});

/**
 * Lists incoming loan requests on the caller's tools (`ownerId === caller._id`).
 * Never exposes borrower's email or clerkId.
 */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const caller = await requireCurrentUser(ctx);
    const today = todayUtc();

    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", caller._id))
      .order("desc")
      .collect();

    const items: LoanViewItem[] = [];
    for (const loan of loans) {
      const formatted = await formatLoanViewItem(ctx, loan, today);
      if (formatted) {
        items.push(formatted);
      }
    }
    return items;
  },
});
