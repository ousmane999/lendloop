import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { TOOL_CATEGORIES, TOOL_CONDITIONS, TOOL_LIMITS } from "../convex/lib/toolConstants";
import schema from "../convex/schema";
import { getErrorMessage } from "../src/lib/errors";

const modules = import.meta.glob("../convex/**/*.ts");

afterEach(() => {
  vi.useRealTimers();
});

describe("Phase 3 — categories, filters and shared constants", () => {
  it("declares Kitchen and Camping in the single shared category list", () => {
    expect(TOOL_CATEGORIES).toContain("Kitchen");
    expect(TOOL_CATEGORIES).toContain("Camping");
    expect(new Set(TOOL_CATEGORIES).size).toBe(TOOL_CATEGORIES.length);
    expect(TOOL_CONDITIONS).toEqual(["New", "Good", "Fair"]);
  });

  it("creates a Kitchen tool and a Camping tool and finds each one with the category filter", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T12:00:00Z"));

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({ subject: "clerk_alice", name: "Alice" });
    const asBob = t.withIdentity({ subject: "clerk_bob", name: "Bob" });
    await asAlice.mutation(api.users.store, {});
    await asBob.mutation(api.users.store, {});

    const mixerId = await asAlice.mutation(api.tools.create, {
      name: "Stand Mixer",
      category: "Kitchen",
      condition: "Good",
      description: "5-quart stand mixer with dough hook",
    });
    const tentId = await asAlice.mutation(api.tools.create, {
      name: "4-Person Tent",
      category: "Camping",
      condition: "New",
      description: "Waterproof 4-person dome tent",
    });
    await asAlice.mutation(api.tools.create, {
      name: "Cordless Drill",
      category: "Power Tools",
      condition: "Fair",
      description: "18V cordless drill with two batteries",
    });

    const kitchen = await asBob.query(api.tools.list, { category: "Kitchen" });
    expect(kitchen.map((tool) => tool._id)).toEqual([mixerId]);
    expect(kitchen[0]?.category).toBe("Kitchen");

    const camping = await asBob.query(api.tools.list, { category: "Camping" });
    expect(camping.map((tool) => tool._id)).toEqual([tentId]);
    expect(camping[0]?.category).toBe("Camping");

    expect(await asBob.query(api.tools.list, {})).toHaveLength(3);

    // Public directory shows name + category only, including the new categories
    const publicTools = await t.query(api.tools.listPublic, {});
    expect(publicTools.map((tool) => tool.category).sort()).toEqual([
      "Camping",
      "Kitchen",
      "Power Tools",
    ]);

    // Availability filter combined with the category filter
    await asBob.mutation(api.loans.request, {
      toolId: mixerId,
      startDate: "2026-12-28",
      endDate: "2026-12-30",
    });
    await asAlice.mutation(api.loans.approve, {
      loanId: (await asBob.query(api.loans.mine, {}))[0]!._id,
    });

    expect(await asBob.query(api.tools.list, { category: "Kitchen" })).toHaveLength(1);
    expect(
      await asBob.query(api.tools.list, { category: "Kitchen", onlyAvailable: true }),
    ).toHaveLength(0);
    expect(
      await asBob.query(api.tools.list, { category: "Camping", onlyAvailable: true }),
    ).toHaveLength(1);
  });

  it("accepts every category from the shared list and rejects unknown ones", async () => {
    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({ subject: "clerk_alice", name: "Alice" });
    await asAlice.mutation(api.users.store, {});

    // Schema validators are built from the same list, so each category must be creatable and filterable.
    for (const category of TOOL_CATEGORIES) {
      await asAlice.mutation(api.tools.create, {
        name: `Sample ${category}`,
        category,
        condition: "Good",
        description: "Sample description",
      });
      const found = await asAlice.query(api.tools.list, { category });
      expect(found).toHaveLength(1);
    }

    await expect(
      asAlice.mutation(api.tools.create, {
        name: "Mystery item",
        category: "Bogus" as unknown as "Other",
        condition: "Good",
        description: "Not a real category",
      }),
    ).rejects.toThrow();
  });

  it("enforces the shared length limits on the server", async () => {
    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({ subject: "clerk_alice", name: "Alice" });
    await asAlice.mutation(api.users.store, {});

    await expect(
      asAlice.mutation(api.tools.create, {
        name: "x".repeat(TOOL_LIMITS.NAME_MAX + 1),
        category: "Kitchen",
        condition: "Good",
        description: "Valid description",
      }),
    ).rejects.toThrow(/must not exceed/i);

    await expect(
      asAlice.mutation(api.tools.create, {
        name: "Valid name",
        category: "Camping",
        condition: "Good",
        description: "x".repeat(TOOL_LIMITS.DESCRIPTION_MAX + 1),
      }),
    ).rejects.toThrow(/must not exceed/i);

    await expect(
      asAlice.mutation(api.tools.create, {
        name: "x",
        category: "Kitchen",
        condition: "Good",
        description: "Valid description",
      }),
    ).rejects.toThrow(/at least/i);
  });

  it("throws ConvexError instances for user-facing errors and extracts clean UI messages via getErrorMessage", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T12:00:00Z"));

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({ subject: "clerk_alice", name: "Alice" });
    await asAlice.mutation(api.users.store, {});

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Cast Iron Dutch Oven",
      category: "Kitchen",
      condition: "Good",
      description: "6-quart enameled cast iron pot",
    });

    let caughtError: unknown;
    try {
      await asAlice.mutation(api.loans.request, {
        toolId,
        startDate: "2026-12-29",
        endDate: "2026-12-30",
      });
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(ConvexError);
    expect(getErrorMessage(caughtError)).toBe(
      "Invalid loan request: you cannot borrow your own tool.",
    );

    // Also verifies generic production-masked Server Error falls back cleanly without leaking stack traces
    expect(getErrorMessage(new Error("[Request ID: abc] Server Error"), "Fallback message")).toBe(
      "Fallback message",
    );
  });
});
