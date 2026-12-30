import { defineSchema, defineTable } from "convex/server";
import { v, type VLiteral, type VUnion } from "convex/values";
import { TOOL_CATEGORIES, TOOL_CONDITIONS } from "./lib/toolConstants";

/**
 * Builds a `v.union(v.literal(...), ...)` validator from a readonly list of strings,
 * so allowed values are declared once (see convex/lib/toolConstants.ts).
 */
function literalUnion<const T extends readonly [string, string, ...string[]]>(values: T) {
  const members = values.map((value) => v.literal(value));
  return v.union(...(members as unknown as VLiteral<T[number]>[])) as unknown as VUnion<
    T[number],
    VLiteral<T[number]>[],
    "required"
  >;
}

export const userRoleValidator = v.union(v.literal("user"), v.literal("admin"));

export const toolCategoryValidator = literalUnion(TOOL_CATEGORIES);

export const toolConditionValidator = literalUnion(TOOL_CONDITIONS);

export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const automationEventTypeValidator = v.union(
  v.literal("notify"),
  v.literal("reminder"),
  v.literal("error"),
);

export const automationEventStatusValidator = v.union(
  v.literal("pending"),
  v.literal("reserved"),
  v.literal("sent"),
  v.literal("failed"),
);

export const auditTargetTypeValidator = v.union(
  v.literal("tool"),
  v.literal("loan"),
  v.literal("user"),
  v.literal("automation"),
);

export default defineSchema({
  users: defineTable({
    clerkId: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: userRoleValidator,
    isTrustedLender: v.boolean(),
  }).index("by_clerkId", ["clerkId"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
    removedAt: v.optional(v.number()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatusValidator,
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool", ["toolId"])
    .index("by_owner", ["ownerId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_status_endDate", ["status", "endDate"]),

  automationEvents: defineTable({
    eventKey: v.string(),
    loanId: v.optional(v.id("loans")),
    type: automationEventTypeValidator,
    status: automationEventStatusValidator,
    attempts: v.number(),
    reservedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    sentAt: v.optional(v.number()),
  })
    .index("by_eventKey", ["eventKey"])
    .index("by_loan", ["loanId"]),

  auditLogs: defineTable({
    actorId: v.optional(v.id("users")),
    action: v.string(),
    targetType: auditTargetTypeValidator,
    targetId: v.string(),
    at: v.number(),
  }).index("by_target", ["targetType", "targetId"]),
});
