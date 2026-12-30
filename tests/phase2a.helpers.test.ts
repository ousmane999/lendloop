import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../convex/_generated/api";
import {
  assertLoanBorrower,
  assertLoanOwner,
  assertToolOwner,
  requireAdmin,
  requireCurrentUser,
  toPublicUserSummary,
} from "../convex/lib/auth";
import {
  doDateRangesOverlap,
  isLoanOverdue,
  isValidIsoDate,
  todayUtc,
  validateLoanDateRange,
} from "../convex/lib/dates";
import {
  assertAllowedLoanTransition,
  assertNoApprovedLoanOverlap,
  assertNotOwnTool,
  assertOwnerCanRemoveTool,
  cancelPendingLoansForRemovedTool,
  computeIsToolAvailable,
  TEXT_LIMITS,
  validateBoundedText,
} from "../convex/lib/rules";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

describe("Phase 2A — convex/lib/dates.ts", () => {
  it("formats UTC dates strictly as YYYY-MM-DD", () => {
    const sample = new Date(Date.UTC(2026, 11, 25, 23, 45, 0));
    expect(todayUtc(sample)).toBe("2026-12-25");
  });

  it("accepts real calendar YYYY-MM-DD dates and rejects malformed or impossible dates", () => {
    expect(isValidIsoDate("2026-12-25")).toBe(true);
    expect(isValidIsoDate("2028-02-29")).toBe(true); // leap year

    expect(isValidIsoDate("2026-02-29")).toBe(false); // non-leap year
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("25/12/2026")).toBe(false);
    expect(isValidIsoDate("2026-1-5")).toBe(false);
  });

  it("rejects past startDate and endDate earlier than startDate", () => {
    const today = "2026-12-25";

    expect(() => validateLoanDateRange("2026-12-24", "2026-12-26", today)).toThrow(
      /cannot start in the past/i,
    );
    expect(() => validateLoanDateRange("2026-12-27", "2026-12-26", today)).toThrow(
      /endDate cannot be earlier than startDate/i,
    );

    // Same-day and future ranges succeed
    expect(() => validateLoanDateRange("2026-12-25", "2026-12-25", today)).not.toThrow();
    expect(() => validateLoanDateRange("2026-12-25", "2026-12-30", today)).not.toThrow();
  });

  it("detects all inclusive date overlaps (exact, partial, enclosing, same-day boundary)", () => {
    // Disjoint
    expect(doDateRangesOverlap("2026-05-01", "2026-05-04", "2026-05-05", "2026-05-08")).toBe(false);
    // Touching on boundary day (inclusive)
    expect(doDateRangesOverlap("2026-05-01", "2026-05-05", "2026-05-05", "2026-05-08")).toBe(true);
    // Partial overlap
    expect(doDateRangesOverlap("2026-05-03", "2026-05-07", "2026-05-05", "2026-05-10")).toBe(true);
    // Enclosing
    expect(doDateRangesOverlap("2026-05-01", "2026-05-15", "2026-05-05", "2026-05-06")).toBe(true);
  });

  it("computes overdue status strictly for approved loans with endDate < today", () => {
    expect(isLoanOverdue("approved", "2026-12-24", "2026-12-25")).toBe(true);
    expect(isLoanOverdue("approved", "2026-12-25", "2026-12-25")).toBe(false);
    expect(isLoanOverdue("returned", "2026-12-20", "2026-12-25")).toBe(false);
    expect(isLoanOverdue("pending", "2026-12-20", "2026-12-25")).toBe(false);
  });
});

describe("Phase 2A — convex/lib/auth.ts", () => {
  it("enforces authentication, admin role from Convex DB, ownership checks, and safe user projection", async () => {
    const t = convexTest(schema, modules);

    // 1. Unauthenticated caller fails requireCurrentUser & requireAdmin
    await expect(t.run((ctx) => requireCurrentUser(ctx))).rejects.toThrow(/Unauthorized/i);
    await expect(t.run((ctx) => requireAdmin(ctx))).rejects.toThrow(/Unauthorized/i);

    // Create Alice (owner) and Bob (regular user)
    const asAlice = t.withIdentity({
      subject: "clerk_alice",
      name: "Alice",
      email: "alice@secret.example",
    });
    const asBob = t.withIdentity({
      subject: "clerk_bob",
      name: "Bob",
      email: "bob@secret.example",
    });

    const aliceId = await asAlice.mutation(api.users.store, {});
    const bobId = await asBob.mutation(api.users.store, {});

    // 2. Regular user fails requireAdmin
    await expect(asBob.run((ctx) => requireAdmin(ctx))).rejects.toThrow(/Forbidden/i);

    // 3. Promoted admin passes requireAdmin
    await t.mutation(internal.users.bootstrapAdmin, { clerkId: "clerk_alice" });
    const adminDoc = await asAlice.run((ctx) => requireAdmin(ctx));
    expect(adminDoc._id).toBe(aliceId);

    // 4. Safe user summary strips clerkId and email
    const publicSummary = toPublicUserSummary(adminDoc);
    expect(publicSummary).toEqual({
      _id: aliceId,
      name: "Alice",
      isTrustedLender: false,
    });
    expect(publicSummary).not.toHaveProperty("email");
    expect(publicSummary).not.toHaveProperty("clerkId");

    // 5. Ownership & borrower assertions reject wrong user
    const { tool, loan, bobDoc } = await t.run(async (ctx) => {
      const toolId = await ctx.db.insert("tools", {
        ownerId: aliceId,
        name: "Cordless Drill",
        category: "Power Tools",
        condition: "Good",
        description: "18V cordless drill",
      });
      const loanId = await ctx.db.insert("loans", {
        toolId,
        ownerId: aliceId,
        borrowerId: bobId,
        startDate: "2026-12-26",
        endDate: "2026-12-28",
        status: "pending",
      });
      const tDoc = (await ctx.db.get(toolId))!;
      const lDoc = (await ctx.db.get(loanId))!;
      const bDoc = (await ctx.db.get(bobId))!;
      return { tool: tDoc, loan: lDoc, bobDoc: bDoc };
    });

    expect(() => assertToolOwner(tool, bobDoc)).toThrow(/Forbidden/i);
    expect(() => assertLoanOwner(loan, bobDoc)).toThrow(/Forbidden/i);
    expect(() => assertLoanBorrower(loan, adminDoc)).toThrow(/Forbidden/i);

    expect(() => assertToolOwner(tool, adminDoc)).not.toThrow();
    expect(() => assertLoanOwner(loan, adminDoc)).not.toThrow();
    expect(() => assertLoanBorrower(loan, bobDoc)).not.toThrow();
  });
});

describe("Phase 2A — convex/lib/rules.ts", () => {
  it("enforces bounded text lengths and self-borrowing prohibition", async () => {
    expect(
      validateBoundedText("  Hammer  ", "name", { maxLength: TEXT_LIMITS.TOOL_NAME_MAX }),
    ).toBe("Hammer");
    expect(() => validateBoundedText("   ", "name", { maxLength: 80 })).toThrow(/at least 1/i);
    expect(() =>
      validateBoundedText("x".repeat(TEXT_LIMITS.TOOL_NAME_MAX + 1), "name", {
        maxLength: TEXT_LIMITS.TOOL_NAME_MAX,
      }),
    ).toThrow(/must not exceed/i);

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({ subject: "clerk_alice_self", name: "Alice" });
    const aliceId = await asAlice.mutation(api.users.store, {});

    expect(() => assertNotOwnTool(aliceId, aliceId)).toThrow(/cannot borrow your own tool/i);
  });

  it("marks a tool UNAVAILABLE as soon as an approved loan has started and is not returned, EVEN IF overdue", () => {
    const today = "2026-12-25";
    const activeTool = { removedAt: undefined };

    // Future approved loan has not started yet -> available today
    expect(
      computeIsToolAvailable(
        activeTool,
        [{ status: "approved", startDate: "2026-12-28", endDate: "2026-12-30" }],
        today,
      ),
    ).toBe(true);

    // Approved loan active today -> unavailable
    expect(
      computeIsToolAvailable(
        activeTool,
        [{ status: "approved", startDate: "2026-12-24", endDate: "2026-12-27" }],
        today,
      ),
    ).toBe(false);

    // OVERDUE approved loan (endDate in the past, still not returned) -> MUST remain unavailable
    expect(
      computeIsToolAvailable(
        activeTool,
        [{ status: "approved", startDate: "2026-12-10", endDate: "2026-12-15" }],
        today,
      ),
    ).toBe(false);

    // Once marked returned -> available again
    expect(
      computeIsToolAvailable(
        activeTool,
        [{ status: "returned", startDate: "2026-12-10", endDate: "2026-12-15" }],
        today,
      ),
    ).toBe(true);

    // Logically removed tool -> unavailable
    expect(computeIsToolAvailable({ removedAt: 1700000000000 }, [], today)).toBe(false);
  });

  it("rejects overlapping approved loans and blocks immediate loans when an overdue loan is unreturned", async () => {
    const t = convexTest(schema, modules);
    const today = "2026-12-25";

    const { toolId, overdueToolId } = await t.run(async (ctx) => {
      const aliceId = await ctx.db.insert("users", {
        clerkId: "c_alice",
        name: "Alice",
        role: "user",
        isTrustedLender: false,
      });
      const bobId = await ctx.db.insert("users", {
        clerkId: "c_bob",
        name: "Bob",
        role: "user",
        isTrustedLender: false,
      });
      const t1 = await ctx.db.insert("tools", {
        ownerId: aliceId,
        name: "Circular Saw",
        category: "Power Tools",
        condition: "Good",
        description: "7-1/4 inch saw",
      });
      await ctx.db.insert("loans", {
        toolId: t1,
        ownerId: aliceId,
        borrowerId: bobId,
        startDate: "2026-12-27",
        endDate: "2026-12-29",
        status: "approved",
      });

      const t2 = await ctx.db.insert("tools", {
        ownerId: aliceId,
        name: "Extension Ladder",
        category: "Ladders & Access",
        condition: "Good",
        description: "24ft aluminum ladder",
      });
      await ctx.db.insert("loans", {
        toolId: t2,
        ownerId: aliceId,
        borrowerId: bobId,
        startDate: "2026-12-15",
        endDate: "2026-12-20",
        status: "approved", // overdue on 2026-12-25!
      });

      return { toolId: t1, overdueToolId: t2 };
    });

    // Overlapping range fails
    await expect(
      t.run((ctx) =>
        assertNoApprovedLoanOverlap(ctx, toolId, "2026-12-28", "2026-12-31", { today }),
      ),
    ).rejects.toThrow(/Date conflict/i);

    // Non-overlapping range succeeds
    await t.run((ctx) =>
      assertNoApprovedLoanOverlap(ctx, toolId, "2026-12-30", "2026-12-31", { today }),
    );

    // Tool with overdue unreturned loan cannot be borrowed starting today
    await expect(
      t.run((ctx) =>
        assertNoApprovedLoanOverlap(ctx, overdueToolId, "2026-12-25", "2026-12-26", { today }),
      ),
    ).rejects.toThrow(/overdue loan has not been returned/i);
  });

  it("blocks owner removal during an active approved loan, while admin removal cancels pending loans and leaves approved loan returnable", async () => {
    const t = convexTest(schema, modules);

    const { toolId, pendingLoanId, approvedLoanId } = await t.run(async (ctx) => {
      const aliceId = await ctx.db.insert("users", {
        clerkId: "c_alice_2",
        name: "Alice",
        role: "user",
        isTrustedLender: false,
      });
      const bobId = await ctx.db.insert("users", {
        clerkId: "c_bob_2",
        name: "Bob",
        role: "user",
        isTrustedLender: false,
      });
      const charlieId = await ctx.db.insert("users", {
        clerkId: "c_charlie_2",
        name: "Charlie",
        role: "user",
        isTrustedLender: false,
      });

      const createdToolId = await ctx.db.insert("tools", {
        ownerId: aliceId,
        name: "Pressure Washer",
        category: "Cleaning",
        condition: "New",
        description: "2000 PSI electric washer",
      });

      const approvedId = await ctx.db.insert("loans", {
        toolId: createdToolId,
        ownerId: aliceId,
        borrowerId: bobId,
        startDate: "2026-12-25",
        endDate: "2026-12-27",
        status: "approved",
      });

      const pendingId = await ctx.db.insert("loans", {
        toolId: createdToolId,
        ownerId: aliceId,
        borrowerId: charlieId,
        startDate: "2026-12-28",
        endDate: "2026-12-30",
        status: "pending",
      });

      return { toolId: createdToolId, pendingLoanId: pendingId, approvedLoanId: approvedId };
    });

    // Owner is blocked from removing tool while approved loan is unreturned
    await expect(t.run((ctx) => assertOwnerCanRemoveTool(ctx, toolId))).rejects.toThrow(
      /approved loan is still active/i,
    );

    // Admin removes the tool logically: pending requests are cancelled, approved loan stays intact & returnable
    await t.run(async (ctx) => {
      await ctx.db.patch(toolId, { removedAt: Date.now() });
      const cancelled = await cancelPendingLoansForRemovedTool(ctx, toolId);
      expect(cancelled).toBe(1);
    });

    const afterAdminRemoval = await t.run(async (ctx) => {
      const pending = (await ctx.db.get(pendingLoanId))!;
      const approved = (await ctx.db.get(approvedLoanId))!;

      // Confirm transition approved -> returned is still allowed and succeeds on removed tool
      assertAllowedLoanTransition(approved.status, "returned");
      await ctx.db.patch(approvedLoanId, { status: "returned", returnedAt: Date.now() });
      const returned = (await ctx.db.get(approvedLoanId))!;

      return { pendingStatus: pending.status, returnedStatus: returned.status };
    });

    expect(afterAdminRemoval.pendingStatus).toBe("cancelled");
    expect(afterAdminRemoval.returnedStatus).toBe("returned");
  });
});
