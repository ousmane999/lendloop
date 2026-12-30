import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { assertToolOwner, requireCurrentUser, toPublicUserSummary } from "./lib/auth";
import { todayUtc } from "./lib/dates";
import {
  assertOwnerCanRemoveTool,
  cancelPendingLoansForRemovedTool,
  computeIsToolAvailable,
  recordAuditLog,
  validateBoundedText,
} from "./lib/rules";
import { TOOL_LIMITS } from "./lib/toolConstants";
import { toolCategoryValidator, toolConditionValidator } from "./schema";

async function loadLoansByTool(ctx: QueryCtx, toolId: Doc<"tools">["_id"]) {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
}

/**
 * Public visitor directory: returns ONLY `{ _id, name, category }` for currently available tools.
 * Never exposes ownerId, owner email/clerkId, condition, description, or removed/unavailable tools.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const allTools = await ctx.db.query("tools").collect();

    const availablePublicTools: Array<{
      _id: Doc<"tools">["_id"];
      name: string;
      category: Doc<"tools">["category"];
    }> = [];

    for (const tool of allTools) {
      if (tool.removedAt !== undefined) {
        continue;
      }
      const toolLoans = await loadLoansByTool(ctx, tool._id);
      if (computeIsToolAvailable(tool, toolLoans, today)) {
        availablePublicTools.push({
          _id: tool._id,
          name: tool.name,
          category: tool.category,
        });
      }
    }

    return availablePublicTools;
  },
});

/**
 * Authenticated catalog: lists non-removed tools with optional category/availability filters.
 * Returns ONLY public-safe owner summary (`_id`, `name`, `isTrustedLender`) — never `email` or `clerkId`.
 */
export const list = query({
  args: {
    category: v.optional(toolCategoryValidator),
    onlyAvailable: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const caller = await requireCurrentUser(ctx);
    const today = todayUtc();

    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", args.category!))
          .collect()
      : await ctx.db.query("tools").collect();

    const results = [];

    for (const tool of tools) {
      if (tool.removedAt !== undefined) {
        continue;
      }

      const toolLoans = await loadLoansByTool(ctx, tool._id);
      const isAvailable = computeIsToolAvailable(tool, toolLoans, today);

      if (args.onlyAvailable && !isAvailable) {
        continue;
      }

      const ownerDoc = await ctx.db.get(tool.ownerId);
      if (!ownerDoc) {
        continue;
      }

      results.push({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        isAvailable,
        isOwnTool: tool.ownerId === caller._id,
        owner: toPublicUserSummary(ownerDoc),
      });
    }

    return results;
  },
});

/**
 * Authenticated owner view: lists the caller's own active (non-removed) tool listings.
 */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const caller = await requireCurrentUser(ctx);
    const today = todayUtc();

    const myTools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", caller._id))
      .collect();

    const results = [];
    for (const tool of myTools) {
      if (tool.removedAt !== undefined) {
        continue;
      }
      const toolLoans = await loadLoansByTool(ctx, tool._id);
      results.push({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        isAvailable: computeIsToolAvailable(tool, toolLoans, today),
        hasActiveApprovedLoan: toolLoans.some((l) => l.status === "approved"),
      });
    }

    return results;
  },
});

/**
 * Creates a new tool listing.
 * Security: `ownerId` ALWAYS comes from the authenticated user's JWT, never from arguments.
 */
export const create = mutation({
  args: {
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const name = validateBoundedText(args.name, "tool name", {
      minLength: TOOL_LIMITS.NAME_MIN,
      maxLength: TOOL_LIMITS.NAME_MAX,
    });
    const description = validateBoundedText(args.description, "tool description", {
      minLength: TOOL_LIMITS.DESCRIPTION_MIN,
      maxLength: TOOL_LIMITS.DESCRIPTION_MAX,
    });

    const caller = await requireCurrentUser(ctx);

    const toolId = await ctx.db.insert("tools", {
      ownerId: caller._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
    });

    await recordAuditLog(ctx, {
      actorId: caller._id,
      action: "tool.create",
      targetType: "tool",
      targetId: String(toolId),
    });

    return toolId;
  },
});

/**
 * Updates an existing tool listing.
 * Security: strictly restricted to the tool's owner; rejects removed tools.
 */
export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const name = validateBoundedText(args.name, "tool name", {
      minLength: TOOL_LIMITS.NAME_MIN,
      maxLength: TOOL_LIMITS.NAME_MAX,
    });
    const description = validateBoundedText(args.description, "tool description", {
      minLength: TOOL_LIMITS.DESCRIPTION_MIN,
      maxLength: TOOL_LIMITS.DESCRIPTION_MAX,
    });

    const caller = await requireCurrentUser(ctx);
    const tool = await ctx.db.get(args.toolId);

    if (!tool || tool.removedAt !== undefined) {
      throw new ConvexError("Tool not found or has already been removed.");
    }

    assertToolOwner(tool, caller);

    await ctx.db.patch(tool._id, {
      name,
      category: args.category,
      condition: args.condition,
      description,
    });

    await recordAuditLog(ctx, {
      actorId: caller._id,
      action: "tool.update",
      targetType: "tool",
      targetId: String(tool._id),
    });

    return tool._id;
  },
});

/**
 * Logically removes a tool (`removedAt`) as its owner.
 * Rules:
 * - Only the tool owner can call `tools.remove`.
 * - Fails if the tool has an `approved` loan that has not been returned yet.
 * - Automatically cancels all `pending` loan requests on the tool.
 */
export const remove = mutation({
  args: {
    toolId: v.id("tools"),
  },
  handler: async (ctx, args) => {
    const caller = await requireCurrentUser(ctx);
    const tool = await ctx.db.get(args.toolId);

    if (!tool || tool.removedAt !== undefined) {
      throw new ConvexError("Tool not found or has already been removed.");
    }

    assertToolOwner(tool, caller);
    await assertOwnerCanRemoveTool(ctx, tool._id);

    const now = Date.now();
    await ctx.db.patch(tool._id, { removedAt: now });
    const cancelledPendingCount = await cancelPendingLoansForRemovedTool(ctx, tool._id);

    await recordAuditLog(ctx, {
      actorId: caller._id,
      action: "tool.remove",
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
