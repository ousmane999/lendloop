import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireAdmin, toPublicUserSummary, type PublicUserSummary } from "./lib/auth";
import { todayUtc } from "./lib/dates";
import {
  cancelPendingLoansForRemovedTool,
  computeIsToolAvailable,
  recordAuditLog,
} from "./lib/rules";
import { formatLoanViewItem, type LoanViewItem } from "./loans";

export interface AdminToolItem {
  _id: Doc<"tools">["_id"];
  name: string;
  category: Doc<"tools">["category"];
  condition: Doc<"tools">["condition"];
  description: string;
  isAvailable: boolean;
  activeApprovedLoansCount: number;
  pendingLoansCount: number;
  owner: PublicUserSummary;
}

export interface AdminUserItem {
  _id: Doc<"users">["_id"];
  name: string;
  role: Doc<"users">["role"];
  isTrustedLender: boolean;
  activeToolsCount: number;
}

export interface AdminAutomationIssueItem {
  _id: Doc<"automationEvents">["_id"];
  eventKey: string;
  type: Doc<"automationEvents">["type"];
  status: Doc<"automationEvents">["status"];
  attempts: number;
  lastError: string | null;
  createdAt: number;
}

/**
 * Admin moderation: lists all active (non-removed) tool listings across the platform.
 * Never exposes any user's `email` or `clerkId`.
 */
export const listTools = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const today = todayUtc();

    const tools = await ctx.db.query("tools").order("desc").collect();
    const items: AdminToolItem[] = [];

    for (const tool of tools) {
      if (tool.removedAt !== undefined) {
        continue;
      }

      const [ownerDoc, toolLoans] = await Promise.all([
        ctx.db.get(tool.ownerId),
        ctx.db
          .query("loans")
          .withIndex("by_tool", (q) => q.eq("toolId", tool._id))
          .collect(),
      ]);

      if (!ownerDoc) {
        continue;
      }

      items.push({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        isAvailable: computeIsToolAvailable(tool, toolLoans, today),
        activeApprovedLoansCount: toolLoans.filter((l) => l.status === "approved").length,
        pendingLoansCount: toolLoans.filter((l) => l.status === "pending").length,
        owner: toPublicUserSummary(ownerDoc),
      });
    }

    return items;
  },
});

/**
 * Admin moderation: lists registered users so an admin can grant or revoke the "Trusted Lender" status.
 * Never exposes `email` or `clerkId`, and provides no role-change capability.
 */
export const listUsers = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const [users, tools] = await Promise.all([
      ctx.db.query("users").order("asc").collect(),
      ctx.db.query("tools").collect(),
    ]);

    const activeToolCounts = new Map<string, number>();
    for (const tool of tools) {
      if (tool.removedAt === undefined) {
        const key = String(tool.ownerId);
        activeToolCounts.set(key, (activeToolCounts.get(key) ?? 0) + 1);
      }
    }

    const items: AdminUserItem[] = users.map((user) => ({
      _id: user._id,
      name: user.name,
      role: user.role,
      isTrustedLender: user.isTrustedLender,
      activeToolsCount: activeToolCounts.get(String(user._id)) ?? 0,
    }));

    return items;
  },
});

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
 * Records every change in `auditLogs`. Never modifies user roles.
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

/**
 * Admin observability: lists failed automation events and errors reported by the n8n `errors` workflow.
 */
export const listAutomationIssues = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const events = await ctx.db.query("automationEvents").order("desc").collect();
    const issues: AdminAutomationIssueItem[] = [];

    for (const ev of events) {
      if (ev.status === "failed" || ev.type === "error") {
        issues.push({
          _id: ev._id,
          eventKey: ev.eventKey,
          type: ev.type,
          status: ev.status,
          attempts: ev.attempts,
          lastError: ev.lastError ?? null,
          createdAt: ev._creationTime,
        });
      }
    }

    return issues;
  },
});
