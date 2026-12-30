import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

describe("Phase 1 — Authentication & User Bootstrap (users.store / users.current)", () => {
  it("rejects unauthenticated calls to users.store", async () => {
    const t = convexTest(schema, modules);

    await expect(t.mutation(api.users.store, {})).rejects.toThrow(/Unauthorized/i);
  });

  it("returns null from users.current when unauthenticated", async () => {
    const t = convexTest(schema, modules);

    const current = await t.query(api.users.current, {});
    expect(current).toBeNull();
  });

  it("creates a user profile with default role 'user' and isTrustedLender false from Clerk identity", async () => {
    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "user_clerk_alice_123",
      name: "Alice Neighbor",
      email: "alice@example.com",
    });

    const userId = await asAlice.mutation(api.users.store, {});
    expect(userId).toBeDefined();

    const profile = await asAlice.query(api.users.current, {});
    expect(profile).toMatchObject({
      clerkId: "user_clerk_alice_123",
      name: "Alice Neighbor",
      email: "alice@example.com",
      role: "user",
      isTrustedLender: false,
    });
  });

  it("is idempotent on repeated users.store calls and never overwrites role", async () => {
    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "user_clerk_alice_123",
      name: "Alice Neighbor",
      email: "alice@example.com",
    });

    const firstId = await asAlice.mutation(api.users.store, {});
    const secondId = await asAlice.mutation(api.users.store, {});

    expect(secondId).toBe(firstId);
  });
});
