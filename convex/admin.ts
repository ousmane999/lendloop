import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireAdmin, toPublicUserSummary } from "./lib/auth";
import { todayUtc } from "./lib/dates";
import { cancelPendingLoansForRemovedTool, recordAuditLog } from "./lib/rules";
import { formatLoanViewItem, type LoanViewItem } from "./loans";

/**
 * Admin moderation: logically removes any tool listing (`removedAt`).
 * Rules:
 * - Role is verified from the Convex `users` table (`requireAdmin`).
 * - Cancels all `pending` loan requests on that tool.
 * - Keeps any `approved` loan intact so its owner can still call `loans.markReturned` once physically returned.
 */
export const removeTool = mutation({
  args: {
    toolId: v.id("tools"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const tool = await ctx.db.get(args.toolId);

    if (!tool) {
      throw new ConvexError("Tool not found.");
    }
    if (tool.removedAt !== undefined) {
      return {
        toolId: tool._id,
        cancelledPendingCount: 0,
      };
    }

    const now = Date.now();
    await ctx.db.patch(tool._id, { removedAt: now });
    const cancelledPendingCount = await cancelPendingLoansForRemovedTool(ctx, tool._id);

    await recordAuditLog(ctx, {
      actorId: admin._id,
      action: "admin.remove_tool",
      targetType: "tool",
      targetId: String(tool._id),
      at: now,
    });

    return {
      toolId: tool._id,
      cancelledPendingCount,
    };
  },
});

/**
 * Admin view: lists all loans across the platform with overdue calculation and public-safe user summaries
 * (never exposes user `email` or `clerkId`).
 */
export const allLoans = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const today = todayUtc();

    const loans = await ctx.db.query("loans").order("desc").collect();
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
 * Admin moderation: grants or revokes the "Trusted Lender" badge on a user profile.
 */
export const setTrusted = mutation({
  args: {
    userId: v.id("users"),
    isTrustedLender: v.boolean(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const targetUser = await ctx.db.get(args.userId);

    if (!targetUser) {
      throw new ConvexError("Target user not found.");
    }

    await ctx.db.patch(targetUser._id, {
      isTrustedLender: args.isTrustedLender,
    });

    await recordAuditLog(ctx, {
      actorId: admin._id,
      action: args.isTrustedLender ? "admin.grant_trusted_lender" : "admin.revoke_trusted_lender",
      targetType: "user",
      targetId: String(targetUser._id),
    });

    return toPublicUserSummary({
      ...targetUser,
      isTrustedLender: args.isTrustedLender,
    });
  },
});
