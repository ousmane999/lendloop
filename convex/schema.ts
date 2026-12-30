import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const userRoleValidator = v.union(v.literal("user"), v.literal("admin"));

export const toolCategoryValidator = v.union(
  v.literal("Power Tools"),
  v.literal("Hand Tools"),
  v.literal("Gardening"),
  v.literal("Ladders & Access"),
  v.literal("Cleaning"),
  v.literal("Automotive"),
  v.literal("Painting"),
  v.literal("Other"),
);

export const toolConditionValidator = v.union(
  v.literal("New"),
  v.literal("Good"),
  v.literal("Fair"),
);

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
