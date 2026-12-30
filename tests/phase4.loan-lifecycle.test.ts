import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

afterEach(() => {
  vi.useRealTimers();
});

describe("Phase 4 — Loan Lifecycle & Duplicate Overlapping Pending Guard", () => {
  it("prevents the same borrower from submitting two overlapping pending requests on the same tool", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T10:00:00Z"));

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({ subject: "clerk_alice", name: "Alice Lender" });
    const asBob = t.withIdentity({ subject: "clerk_bob", name: "Bob Borrower" });
    const asCharlie = t.withIdentity({ subject: "clerk_charlie", name: "Charlie Neighbor" });

    await asAlice.mutation(api.users.store, {});
    await asBob.mutation(api.users.store, {});
    await asCharlie.mutation(api.users.store, {});

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Camping Stove",
      category: "Camping",
      condition: "Good",
      description: "Two-burner propane camping stove",
    });

    const firstPendingId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-29",
      endDate: "2026-12-31",
    });

    // 1. Exact duplicate pending request from Bob -> rejected
    await expect(
      asBob.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-29",
        endDate: "2026-12-31",
      }),
    ).rejects.toThrow(/already have a pending request/i);

    // 2. Partially overlapping / boundary-touching pending request from Bob -> rejected
    await expect(
      asBob.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-31",
        endDate: "2027-01-02",
      }),
    ).rejects.toThrow(/already have a pending request/i);

    // 3. Disjoint future dates from Bob on the same tool -> allowed
    const disjointBobId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2027-01-03",
      endDate: "2027-01-05",
    });
    expect(disjointBobId).toBeDefined();

    // 4. Different borrower (Charlie) requesting the exact same dates while still pending -> allowed
    const charliePendingId = await asCharlie.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-29",
      endDate: "2026-12-31",
    });
    expect(charliePendingId).toBeDefined();

    // 5. Once Bob cancels his first pending request, he can request those dates again
    await asBob.mutation(api.loans.cancel, { loanId: firstPendingId });
    const reRequestedId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-29",
      endDate: "2026-12-30",
    });
    expect(reRequestedId).toBeDefined();
  });

  it("completes the full two-account loan lifecycle across tools.list, loans.mine, and loans.incoming", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T09:00:00Z"));

    const t = convexTest(schema, modules);
    const asLender = t.withIdentity({ subject: "clerk_lender", name: "Alice" });
    const asBorrower = t.withIdentity({ subject: "clerk_borrower", name: "Bob" });

    await asLender.mutation(api.users.store, {});
    await asBorrower.mutation(api.users.store, {});

    const toolId = await asLender.mutation(api.tools.create, {
      name: "Food Dehydrator",
      category: "Kitchen",
      condition: "New",
      description: "6-tray stainless steel dehydrator",
    });

    // Step 1: Borrower requests loan starting today
    const loanId = await asBorrower.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-28",
      endDate: "2026-12-30",
    });

    // Borrower sees pending in My Requests; Lender sees pending in Incoming
    const borrowerAfterRequest = await asBorrower.query(api.loans.mine, {});
    expect(borrowerAfterRequest).toHaveLength(1);
    expect(borrowerAfterRequest[0]).toMatchObject({
      _id: loanId,
      status: "pending",
      isOverdue: false,
    });

    const incomingAfterRequest = await asLender.query(api.loans.incoming, {});
    expect(incomingAfterRequest).toHaveLength(1);
    expect(incomingAfterRequest[0]?.borrower.name).toBe("Bob");

    // Step 2: Lender approves -> tool immediately becomes unavailable in catalog
    await asLender.mutation(api.loans.approve, { loanId });
    const catalogDuringLoan = await asBorrower.query(api.tools.list, {});
    expect(catalogDuringLoan[0]?.isAvailable).toBe(false);

    // Step 3: Time passes past endDate -> loan shows as Overdue in both views
    vi.setSystemTime(new Date("2026-12-31T09:00:00Z"));
    expect((await asBorrower.query(api.loans.mine, {}))[0]?.isOverdue).toBe(true);
    expect((await asLender.query(api.loans.incoming, {}))[0]?.isOverdue).toBe(true);

    // Step 4: Lender confirms return -> status becomes returned, overdue clears, tool is available again
    await asLender.mutation(api.loans.markReturned, { loanId });
    const finalLoan = (await asBorrower.query(api.loans.mine, {}))[0]!;
    expect(finalLoan.status).toBe("returned");
    expect(finalLoan.isOverdue).toBe(false);
    expect(finalLoan.returnedAt).toBeTypeOf("number");

    const catalogAfterReturn = await asBorrower.query(api.tools.list, {});
    expect(catalogAfterReturn[0]?.isAvailable).toBe(true);
  });

  it("supports the decline and cancel terminal branches cleanly", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T09:00:00Z"));

    const t = convexTest(schema, modules);
    const asLender = t.withIdentity({ subject: "clerk_lender_2", name: "Alice" });
    const asBorrower = t.withIdentity({ subject: "clerk_borrower_2", name: "Bob" });

    await asLender.mutation(api.users.store, {});
    await asBorrower.mutation(api.users.store, {});

    const toolId = await asLender.mutation(api.tools.create, {
      name: "Socket Set",
      category: "Automotive",
      condition: "Good",
      description: "Metric and SAE socket set",
    });

    const toDeclineId = await asBorrower.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-28",
      endDate: "2026-12-29",
    });
    await asLender.mutation(api.loans.decline, { loanId: toDeclineId });

    // Once declined, borrower can submit a new request on the same dates and cancel it
    const toCancelId = await asBorrower.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-28",
      endDate: "2026-12-29",
    });
    await asBorrower.mutation(api.loans.cancel, { loanId: toCancelId });

    const history = await asBorrower.query(api.loans.mine, {});
    expect(history.map((l) => l.status).sort()).toEqual(["cancelled", "declined"]);
  });
});
