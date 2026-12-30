import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

describe("users.store, users.current & users.bootstrapAdmin", () => {
  it("rejects unauthenticated calls to users.store", async () => {
    const t = convexTest(schema, modules);

    await expect(t.mutation(api.users.store, {})).rejects.toThrow(/Unauthorized/i);
  });

  it("returns null from users.current when unauthenticated", async () => {
    const t = convexTest(schema, modules);

    const current = await t.query(api.users.current, {});
    expect(current).toBeNull();
  });

  it("creates a user profile with role 'user', isTrustedLender false, and does not expose clerkId in users.current", async () => {
    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "user_clerk_alice_123",
      name: "Alice Neighbor",
      email: "Alice@Example.com",
    });

    const userId = await asAlice.mutation(api.users.store, {});
    expect(userId).toBeDefined();

    const profile = await asAlice.query(api.users.current, {});
    expect(profile).toEqual({
      _id: userId,
      name: "Alice Neighbor",
      email: "alice@example.com",
      hasEmail: true,
      role: "user",
      isTrustedLender: false,
    });
    expect(profile).not.toHaveProperty("clerkId");
  });

  it("gracefully handles missing email claim from Clerk JWT and updates it once Clerk provides it", async () => {
    const t = convexTest(schema, modules);
    const withoutEmail = t.withIdentity({
      subject: "user_clerk_no_email_456",
      givenName: "Bob",
      familyName: "Builder",
    });

    const userId = await withoutEmail.mutation(api.users.store, {});
    const initialProfile = await withoutEmail.query(api.users.current, {});
    expect(initialProfile).toEqual({
      _id: userId,
      name: "Bob Builder",
      email: null,
      hasEmail: false,
      role: "user",
      isTrustedLender: false,
    });

    const withEmailAddedLater = t.withIdentity({
      subject: "user_clerk_no_email_456",
      givenName: "Bob",
      familyName: "Builder",
      email: "bob@example.com",
    });
    await withEmailAddedLater.mutation(api.users.store, {});
    const updatedProfile = await withEmailAddedLater.query(api.users.current, {});
    expect(updatedProfile?.email).toBe("bob@example.com");
    expect(updatedProfile?.hasEmail).toBe(true);
  });

  it("promotes an existing user to admin ONLY via internal users.bootstrapAdmin and records an audit log", async () => {
    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "user_clerk_admin_1",
      name: "Alice Admin",
      email: "alice@example.com",
    });

    const userId = await asAlice.mutation(api.users.store, {});

    // Verify bootstrapAdmin is NOT exposed on the public `api.users` surface
    expect("bootstrapAdmin" in api.users).toBe(false);

    const result = await t.mutation(internal.users.bootstrapAdmin, {
      clerkId: "user_clerk_admin_1",
    });
    expect(result).toEqual({
      _id: userId,
      name: "Alice Admin",
      role: "admin",
    });

    // Repeated users.store call must NEVER downgrade an admin back to user
    await asAlice.mutation(api.users.store, {});
    const profile = await asAlice.query(api.users.current, {});
    expect(profile?.role).toBe("admin");

    const logs = await t.run(async (ctx) => {
      return await ctx.db
        .query("auditLogs")
        .withIndex("by_target", (q) => q.eq("targetType", "user").eq("targetId", String(userId)))
        .collect();
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.action).toBe("user.bootstrap_admin");
  });

  it("fails clearly when users.bootstrapAdmin is called for an unknown clerkId", async () => {
    const t = convexTest(schema, modules);

    await expect(
      t.mutation(internal.users.bootstrapAdmin, { clerkId: "user_unknown_999" }),
    ).rejects.toThrow(/not found/i);
  });
});
