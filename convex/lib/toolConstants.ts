/**
 * SINGLE SOURCE OF TRUTH for tool categories, conditions and text limits.
 *
 * This module is plain TypeScript (no Convex or React imports) so it can be used by:
 * - convex/schema.ts (validators are built from these arrays),
 * - convex/lib/rules.ts and convex/tools.ts (length validation),
 * - the Next.js frontend (select options, form limits, counters).
 *
 * Add a category here and it automatically appears in the schema validators AND the UI.
 */

export const TOOL_CATEGORIES = [
  "Power Tools",
  "Hand Tools",
  "Gardening",
  "Ladders & Access",
  "Cleaning",
  "Automotive",
  "Painting",
  "Kitchen",
  "Camping",
  "Other",
] as const;

export const TOOL_CONDITIONS = ["New", "Good", "Fair"] as const;

export type ToolCategory = (typeof TOOL_CATEGORIES)[number];
export type ToolCondition = (typeof TOOL_CONDITIONS)[number];

export const DEFAULT_TOOL_CATEGORY: ToolCategory = "Other";
export const DEFAULT_TOOL_CONDITION: ToolCondition = "Good";

export const TOOL_LIMITS = {
  NAME_MIN: 2,
  NAME_MAX: 80,
  DESCRIPTION_MIN: 2,
  DESCRIPTION_MAX: 600,
} as const;
