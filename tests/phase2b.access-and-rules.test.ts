import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { TEXT_LIMITS } from "../convex/lib/rules";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

afterEach(() => {
  vi.useRealTimers();
});

async function seedUsers(t: ReturnType<typeof convexTest>) {
  const asAlice = t.withIdentity({
    subject: "clerk_alice",
    name: "Alice Lender",
    email: "alice.private@example.com",
  });
  const asBob = t.withIdentity({
    subject: "clerk_bob",
    name: "Bob Borrower",
    email: "bob.private@example.com",
  });
  const asCharlie = t.withIdentity({
    subject: "clerk_charlie",
    name: "Charlie Neighbor",
    email: "charlie.private@example.com",
  });
  const asAdmin = t.withIdentity({
    subject: "clerk_admin",
    name: "Dana Moderator",
    email: "dana.admin@example.com",
  });

  const aliceId = await asAlice.mutation(api.users.store, {});
  const bobId = await asBob.mutation(api.users.store, {});
  const charlieId = await asCharlie.mutation(api.users.store, {});
  const adminId = await asAdmin.mutation(api.users.store, {});
  await t.mutation(internal.users.bootstrapAdmin, { clerkId: "clerk_admin" });

  return {
    asAlice,
    asBob,
    asCharlie,
    asAdmin,
    aliceId,
    bobId,
    charlieId,
    adminId,
  };
}

describe("Phase 2B — Forbidden Access & Authorization (tools, loans, admin)", () => {
  it("blocks unauthenticated visitors from every protected query and mutation while allowing tools.listPublic", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob, bobId } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Impact Driver",
      category: "Power Tools",
      condition: "Good",
      description: "Brushless 18V impact driver",
    });

    const loanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-26",
      endDate: "2026-12-28",
    });

    // Public visitor CAN read listPublic
    const publicTools = await t.query(api.tools.listPublic, {});
    expect(publicTools).toHaveLength(1);

    // Public visitor CANNOT invoke any authenticated or admin function
    await expect(t.query(api.tools.list, {})).rejects.toThrow(/Unauthorized/i);
    await expect(t.query(api.tools.mine, {})).rejects.toThrow(/Unauthorized/i);
    await expect(
      t.mutation(api.tools.create, {
        name: "Hammer",
        category: "Hand Tools",
        condition: "Good",
        description: "Claw hammer",
      }),
    ).rejects.toThrow(/Unauthorized/i);
    await expect(
      t.mutation(api.tools.update, {
        toolId,
        name: "Hacked Name",
        category: "Hand Tools",
        condition: "Fair",
        description: "Hacked",
      }),
    ).rejects.toThrow(/Unauthorized/i);
    await expect(t.mutation(api.tools.remove, { toolId })).rejects.toThrow(/Unauthorized/i);

    await expect(
      t.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-29",
        endDate: "2026-12-30",
      }),
    ).rejects.toThrow(/Unauthorized/i);
    await expect(t.mutation(api.loans.approve, { loanId })).rejects.toThrow(/Unauthorized/i);
    await expect(t.mutation(api.loans.decline, { loanId })).rejects.toThrow(/Unauthorized/i);
    await expect(t.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/Unauthorized/i);
    await expect(t.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/Unauthorized/i);
    await expect(t.query(api.loans.mine, {})).rejects.toThrow(/Unauthorized/i);
    await expect(t.query(api.loans.incoming, {})).rejects.toThrow(/Unauthorized/i);

    await expect(t.query(api.admin.allLoans, {})).rejects.toThrow(/Unauthorized/i);
    await expect(t.mutation(api.admin.removeTool, { toolId })).rejects.toThrow(/Unauthorized/i);
    await expect(
      t.mutation(api.admin.setTrusted, { userId: bobId, isTrustedLender: true }),
    ).rejects.toThrow(/Unauthorized/i);
  });

  it("prevents a non-owner neighbor from updating/removing another user's tool or managing their loans", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob, asCharlie } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Hedge Trimmer",
      category: "Gardening",
      condition: "New",
      description: "Cordless hedge trimmer",
    });

    // Bob cannot update or remove Alice's tool
    await expect(
      asBob.mutation(api.tools.update, {
        toolId,
        name: "Bob Trimmer",
        category: "Gardening",
        condition: "Fair",
        description: "Tampered description",
      }),
    ).rejects.toThrow(/Forbidden/i);

    await expect(asBob.mutation(api.tools.remove, { toolId })).rejects.toThrow(/Forbidden/i);

    const loanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-26",
      endDate: "2026-12-28",
    });

    // Borrower (Bob) and bystander (Charlie) cannot approve or decline Alice's incoming loan
    await expect(asBob.mutation(api.loans.approve, { loanId })).rejects.toThrow(/Forbidden/i);
    await expect(asCharlie.mutation(api.loans.decline, { loanId })).rejects.toThrow(/Forbidden/i);

    // Owner (Alice) and bystander (Charlie) cannot cancel Bob's request (borrower-only action)
    await expect(asAlice.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/Forbidden/i);
    await expect(asCharlie.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/Forbidden/i);

    // Once Alice approves, neither Bob nor Charlie can markReturned, and Bob can no longer cancel
    await asAlice.mutation(api.loans.approve, { loanId });
    await expect(asBob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/Forbidden/i);
    await expect(asCharlie.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(
      /Forbidden/i,
    );
    await expect(asBob.mutation(api.loans.cancel, { loanId })).rejects.toThrow(
      /Invalid loan status transition/i,
    );
  });

  it("blocks regular users ('user' role) from calling any admin.* query or mutation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob, asAdmin, aliceId } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Torque Wrench",
      category: "Automotive",
      condition: "Good",
      description: "1/2-inch drive torque wrench",
    });

    // Regular user Bob fails all 3 admin endpoints
    await expect(asBob.query(api.admin.allLoans, {})).rejects.toThrow(/Forbidden/i);
    await expect(asBob.mutation(api.admin.removeTool, { toolId })).rejects.toThrow(/Forbidden/i);
    await expect(
      asBob.mutation(api.admin.setTrusted, { userId: aliceId, isTrustedLender: true }),
    ).rejects.toThrow(/Forbidden/i);

    // Bootstrapped admin succeeds
    const updatedSummary = await asAdmin.mutation(api.admin.setTrusted, {
      userId: aliceId,
      isTrustedLender: true,
    });
    expect(updatedSummary.isTrustedLender).toBe(true);
    await expect(asAdmin.query(api.admin.allLoans, {})).resolves.toEqual([]);
  });
});

describe("Phase 2B — Business Rules, Dates, Overlaps & Overdue Availability", () => {
  it("enforces self-borrowing prohibition, text length limits, and UTC date validation in mutations", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob } = await seedUsers(t);

    // Text length limits on tools.create
    await expect(
      asAlice.mutation(api.tools.create, {
        name: "x".repeat(TEXT_LIMITS.TOOL_NAME_MAX + 1),
        category: "Hand Tools",
        condition: "Good",
        description: "Valid description",
      }),
    ).rejects.toThrow(/must not exceed/i);

    await expect(
      asAlice.mutation(api.tools.create, {
        name: "Valid Name",
        category: "Hand Tools",
        condition: "Good",
        description: "x".repeat(TEXT_LIMITS.TOOL_DESCRIPTION_MAX + 1),
      }),
    ).rejects.toThrow(/must not exceed/i);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Tile Cutter",
      category: "Hand Tools",
      condition: "Good",
      description: "Manual ceramic tile cutter",
    });

    // Self-borrowing forbidden
    await expect(
      asAlice.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-26",
        endDate: "2026-12-27",
      }),
    ).rejects.toThrow(/cannot borrow your own tool/i);

    // Past startDate forbidden
    await expect(
      asBob.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-24",
        endDate: "2026-12-26",
      }),
    ).rejects.toThrow(/cannot start in the past/i);

    // endDate < startDate forbidden
    await expect(
      asBob.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-28",
        endDate: "2026-12-27",
      }),
    ).rejects.toThrow(/endDate cannot be earlier than startDate/i);

    // Impossible calendar date forbidden
    await expect(
      asBob.mutation(api.loans.request, {
        toolId,
        startDate: "2026-02-30",
        endDate: "2026-03-02",
      }),
    ).rejects.toThrow(/Invalid startDate/i);
  });

  it("prevents overlapping approved loans BOTH at request time and when approving competing pending requests", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob, asCharlie } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Miter Saw",
      category: "Power Tools",
      condition: "Good",
      description: "10-inch compound miter saw",
    });

    // Bob and Charlie submit overlapping PENDING requests for overlapping dates (allowed while both pending)
    const bobLoanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-27",
      endDate: "2026-12-29",
    });
    const charlieLoanId = await asCharlie.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-29", // boundary day touches Bob's endDate -> overlap!
      endDate: "2026-12-31",
    });

    // Alice approves Bob's request
    await asAlice.mutation(api.loans.approve, { loanId: bobLoanId });

    // 1. Approving Charlie's competing request now MUST fail due to overlap check at approval
    await expect(asAlice.mutation(api.loans.approve, { loanId: charlieLoanId })).rejects.toThrow(
      /Date conflict/i,
    );

    // 2. A brand-new overlapping request from Charlie also fails at request time
    await expect(
      asCharlie.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-26",
        endDate: "2026-12-27",
      }),
    ).rejects.toThrow(/Date conflict/i);

    // 3. Once Charlie's conflicting pending request is declined, a non-overlapping request succeeds
    await asAlice.mutation(api.loans.decline, { loanId: charlieLoanId });
    const nonOverlappingId = await asCharlie.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-30",
      endDate: "2026-12-31",
    });
    await expect(asAlice.mutation(api.loans.approve, { loanId: nonOverlappingId })).resolves.toBe(
      nonOverlappingId,
    );
  });

  it("treats a tool as unavailable in listPublic and tools.list once an approved loan has started, EVEN WHEN overdue, until markReturned", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T09:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob, asCharlie } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Roofing Ladder",
      category: "Ladders & Access",
      condition: "Good",
      description: "Heavy-duty aluminum ladder",
    });

    const loanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-21",
      endDate: "2026-12-23",
    });
    await asAlice.mutation(api.loans.approve, { loanId });

    // On Dec 20 (loan starts tomorrow Dec 21): tool is still available today
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(1);

    // Advance clock to Dec 22 (during approved loan): tool is unavailable
    vi.setSystemTime(new Date("2026-12-22T09:00:00Z"));
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(0);

    // Advance clock to Dec 26 (loan is OVERDUE: endDate was Dec 23, still NOT returned!)
    vi.setSystemTime(new Date("2026-12-26T09:00:00Z"));
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(0);

    const catalogWhileOverdue = await asCharlie.query(api.tools.list, {});
    expect(catalogWhileOverdue[0]?.isAvailable).toBe(false);
    expect(await asCharlie.query(api.tools.list, { onlyAvailable: true })).toHaveLength(0);

    // Verify overdue flag is true in incoming loans
    const incomingWhileOverdue = await asAlice.query(api.loans.incoming, {});
    expect(incomingWhileOverdue[0]?.isOverdue).toBe(true);

    // Charlie cannot request the overdue unreturned tool for today
    await expect(
      asCharlie.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-26",
        endDate: "2026-12-27",
      }),
    ).rejects.toThrow(/overdue loan has not been returned/i);

    // Once Alice confirms physical return, the tool becomes available again
    await asAlice.mutation(api.loans.markReturned, { loanId });
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(1);
    const catalogAfterReturn = await asCharlie.query(api.tools.list, {});
    expect(catalogAfterReturn[0]?.isAvailable).toBe(true);
  });

  it("blocks owner tool removal during an unreturned loan, while admin.removeTool cancels pending requests and still allows loans.markReturned", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob, asCharlie, asAdmin } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Paint Sprayer",
      category: "Painting",
      condition: "New",
      description: "Airless HVLP paint sprayer",
    });

    const approvedLoanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-25",
      endDate: "2026-12-27",
    });
    await asAlice.mutation(api.loans.approve, { loanId: approvedLoanId });

    const pendingLoanId = await asCharlie.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-28",
      endDate: "2026-12-30",
    });

    // 1. Owner Alice CANNOT remove her tool while Bob still has it (`approved`)
    await expect(asAlice.mutation(api.tools.remove, { toolId })).rejects.toThrow(
      /approved loan is still active/i,
    );

    // 2. Admin removes the tool listing -> pending request is cancelled
    const removal = await asAdmin.mutation(api.admin.removeTool, { toolId });
    expect(removal).toEqual({
      toolId,
      cancelledPendingCount: 1,
    });

    // Removed tool disappears from public and authenticated catalogs
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(0);
    expect(await asBob.query(api.tools.list, {})).toHaveLength(0);

    // Charlie sees his pending loan is now cancelled
    const charlieLoans = await asCharlie.query(api.loans.mine, {});
    expect(charlieLoans[0]?._id).toBe(pendingLoanId);
    expect(charlieLoans[0]?.status).toBe("cancelled");

    // 3. Alice CAN STILL mark Bob's approved loan as returned even after admin removed the tool!
    await expect(
      asAlice.mutation(api.loans.markReturned, { loanId: approvedLoanId }),
    ).resolves.toBe(approvedLoanId);

    const allLoans = await asAdmin.query(api.admin.allLoans, {});
    const returnedLoan = allLoans.find((l) => l._id === approvedLoanId);
    expect(returnedLoan?.status).toBe("returned");
    expect(returnedLoan?.returnedAt).toBeTypeOf("number");
    expect(returnedLoan?.tool.isRemoved).toBe(true);
  });

  it("rejects loans.markReturned when an approved loan has a startDate in the future", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Rotary Hammer",
      category: "Power Tools",
      condition: "Good",
      description: "SDS-Plus rotary hammer drill",
    });

    const futureLoanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-28",
      endDate: "2026-12-30",
    });
    await asAlice.mutation(api.loans.approve, { loanId: futureLoanId });

    // On Dec 25, startDate (Dec 28) is in the future -> markReturned MUST fail
    await expect(
      asAlice.mutation(api.loans.markReturned, { loanId: futureLoanId }),
    ).rejects.toThrow(/before its start date/i);

    // Once startDate arrives (Dec 28), markReturned succeeds
    vi.setSystemTime(new Date("2026-12-28T09:00:00Z"));
    await expect(asAlice.mutation(api.loans.markReturned, { loanId: futureLoanId })).resolves.toBe(
      futureLoanId,
    );
  });
});

describe("Phase 2B — Data Minimization & Privacy Projections", () => {
  it("never leaks another user's email or clerkId in any query and restricts listPublic to {_id, name, category}", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));

    const t = convexTest(schema, modules);
    const { asAlice, asBob, asAdmin } = await seedUsers(t);

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Bench Grinder",
      category: "Power Tools",
      condition: "Good",
      description: "6-inch bench grinder with eye shields",
    });

    // 1. tools.listPublic returns strictly { _id, name, category }
    const publicList = await t.query(api.tools.listPublic, {});
    expect(publicList).toHaveLength(1);
    expect(Object.keys(publicList[0]!).sort()).toEqual(["_id", "category", "name"]);

    // 2. tools.list never contains clerkId or email
    const catalog = await asBob.query(api.tools.list, {});
    const catalogJson = JSON.stringify(catalog);
    expect(catalogJson).not.toContain("alice.private@example.com");
    expect(catalogJson).not.toContain("clerk_alice");
    expect(Object.keys(catalog[0]!.owner).sort()).toEqual(["_id", "isTrustedLender", "name"]);

    // 3. loans.mine, loans.incoming, and admin.allLoans never contain clerkId or email
    await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-26",
      endDate: "2026-12-28",
    });

    const bobMineJson = JSON.stringify(await asBob.query(api.loans.mine, {}));
    const aliceIncomingJson = JSON.stringify(await asAlice.query(api.loans.incoming, {}));
    const adminAllJson = JSON.stringify(await asAdmin.query(api.admin.allLoans, {}));

    for (const payload of [bobMineJson, aliceIncomingJson, adminAllJson]) {
      expect(payload).not.toContain("alice.private@example.com");
      expect(payload).not.toContain("bob.private@example.com");
      expect(payload).not.toContain("clerk_alice");
      expect(payload).not.toContain("clerk_bob");
    }
  });
});
