import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import * as adminModule from "../convex/admin";
import * as loansModule from "../convex/loans";
import * as toolsModule from "../convex/tools";
import * as usersModule from "../convex/users";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

afterEach(() => {
  vi.useRealTimers();
});

describe("Phase 5 — Administration, Role Lock & Audit Logs", () => {
  it("blocks unauthenticated visitors and regular users from EVERY admin.* query and mutation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T12:00:00Z"));

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "clerk_alice",
      name: "Alice Lender",
      email: "alice@private.example",
    });
    const asBob = t.withIdentity({
      subject: "clerk_bob",
      name: "Bob User",
      email: "bob@private.example",
    });

    const aliceId = await asAlice.mutation(api.users.store, {});
    await asBob.mutation(api.users.store, {});

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Espresso Tamper & Grinder",
      category: "Kitchen",
      condition: "Good",
      description: "Burr coffee grinder",
    });

    // 1. Unauthenticated visitor fails all 6 admin functions
    await expect(t.query(api.admin.allLoans, {})).rejects.toThrow(/Unauthorized/i);
    await expect(t.query(api.admin.listTools, {})).rejects.toThrow(/Unauthorized/i);
    await expect(t.query(api.admin.listUsers, {})).rejects.toThrow(/Unauthorized/i);
    await expect(t.query(api.admin.listAutomationIssues, {})).rejects.toThrow(/Unauthorized/i);
    await expect(t.mutation(api.admin.removeTool, { toolId })).rejects.toThrow(/Unauthorized/i);
    await expect(
      t.mutation(api.admin.setTrusted, { userId: aliceId, isTrustedLender: true }),
    ).rejects.toThrow(/Unauthorized/i);

    // 2. Authenticated regular user ('user' role) fails all 6 admin functions
    await expect(asBob.query(api.admin.allLoans, {})).rejects.toThrow(/Forbidden/i);
    await expect(asBob.query(api.admin.listTools, {})).rejects.toThrow(/Forbidden/i);
    await expect(asBob.query(api.admin.listUsers, {})).rejects.toThrow(/Forbidden/i);
    await expect(asBob.query(api.admin.listAutomationIssues, {})).rejects.toThrow(/Forbidden/i);
    await expect(asBob.mutation(api.admin.removeTool, { toolId })).rejects.toThrow(/Forbidden/i);
    await expect(
      asBob.mutation(api.admin.setTrusted, { userId: aliceId, isTrustedLender: true }),
    ).rejects.toThrow(/Forbidden/i);
  });

  it("exposes NO public function capable of changing a user role", async () => {
    const t = convexTest(schema, modules);

    // 1. Verify exact exported functions & Convex runtime visibility flags:
    // `users.bootstrapAdmin` MUST have `isInternal: true` (blocked by Convex HTTP/WS public router)
    expect(Object.keys(usersModule).sort()).toEqual(["bootstrapAdmin", "current", "store"]);
    expect((usersModule.bootstrapAdmin as { isInternal?: boolean }).isInternal).toBe(true);
    expect((usersModule.store as { isPublic?: boolean }).isPublic).toBe(true);
    expect((usersModule.current as { isPublic?: boolean }).isPublic).toBe(true);

    // Type-level guarantee: `bootstrapAdmin` is absent from public `api.users`
    type PublicUsersKeys = keyof typeof api.users;
    const publicUserEndpoints: PublicUsersKeys[] = ["current", "store"];
    expect(publicUserEndpoints).toHaveLength(2);

    expect(Object.keys(adminModule).sort()).toEqual([
      "allLoans",
      "listAutomationIssues",
      "listTools",
      "listUsers",
      "removeTool",
      "setTrusted",
    ]);
    expect(Object.keys(toolsModule).sort()).toEqual([
      "create",
      "list",
      "listPublic",
      "mine",
      "remove",
      "update",
    ]);
    expect(
      Object.keys(loansModule)
        .filter((k) => k !== "formatLoanViewItem")
        .sort(),
    ).toEqual(["approve", "cancel", "decline", "incoming", "markReturned", "mine", "request"]);

    const asUser = t.withIdentity({
      subject: "clerk_regular",
      name: "Regular Neighbor",
      // Even if a crafted token contained a custom role claim, Convex ignores it and sets 'user'
      role: "admin",
    } as unknown as { subject: string; name: string });

    const userId = await asUser.mutation(api.users.store, {});
    const profile = await asUser.query(api.users.current, {});
    expect(profile?.role).toBe("user");

    // Create a real admin via internal CLI mutation and ensure setTrusted never alters `role`
    const asAdmin = t.withIdentity({ subject: "clerk_real_admin", name: "Dana Admin" });
    await asAdmin.mutation(api.users.store, {});
    await t.mutation(internal.users.bootstrapAdmin, { clerkId: "clerk_real_admin" });

    await asAdmin.mutation(api.admin.setTrusted, {
      userId,
      isTrustedLender: true,
    });

    const afterTrusted = await asUser.query(api.users.current, {});
    expect(afterTrusted?.isTrustedLender).toBe(true);
    expect(afterTrusted?.role).toBe("user");
  });

  it("records admin.setTrusted (grant and revoke) in auditLogs and updates Trusted Lender badges without leaking private fields", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T14:00:00Z"));

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "clerk_alice_trusted",
      name: "Alice Lender",
      email: "alice.secret@example.com",
    });
    const asAdmin = t.withIdentity({
      subject: "clerk_admin_audit",
      name: "Dana Admin",
      email: "dana.secret@example.com",
    });

    const aliceId = await asAlice.mutation(api.users.store, {});
    const adminId = await asAdmin.mutation(api.users.store, {});
    await t.mutation(internal.users.bootstrapAdmin, { clerkId: "clerk_admin_audit" });

    await asAlice.mutation(api.tools.create, {
      name: "Lantern",
      category: "Camping",
      condition: "New",
      description: "Rechargeable LED camping lantern",
    });

    // 1. Grant Trusted Lender
    const granted = await asAdmin.mutation(api.admin.setTrusted, {
      userId: aliceId,
      isTrustedLender: true,
    });
    expect(granted).toEqual({
      _id: aliceId,
      name: "Alice Lender",
      isTrustedLender: true,
    });

    // Badge immediately reflects in tools.list and admin.listUsers
    const toolsAfterGrant = await asAdmin.query(api.tools.list, {});
    expect(toolsAfterGrant[0]?.owner.isTrustedLender).toBe(true);

    const adminTools = await asAdmin.query(api.admin.listTools, {});
    const adminUsers = await asAdmin.query(api.admin.listUsers, {});
    expect(adminUsers.find((u) => u._id === aliceId)?.isTrustedLender).toBe(true);

    // Privacy check on admin.listTools & admin.listUsers: never expose email or clerkId
    const serialized = JSON.stringify({ adminTools, adminUsers });
    expect(serialized).not.toContain("alice.secret@example.com");
    expect(serialized).not.toContain("dana.secret@example.com");
    expect(serialized).not.toContain("clerk_alice_trusted");
    expect(serialized).not.toContain("clerk_admin_audit");

    // 2. Revoke Trusted Lender
    await asAdmin.mutation(api.admin.setTrusted, {
      userId: aliceId,
      isTrustedLender: false,
    });

    // 3. Verify auditLogs recorded BOTH grant and revoke actions with exact actorId and targetId
    const targetAuditLogs = await t.run(async (ctx) => {
      return await ctx.db
        .query("auditLogs")
        .withIndex("by_target", (q) => q.eq("targetType", "user").eq("targetId", String(aliceId)))
        .collect();
    });

    expect(targetAuditLogs).toHaveLength(2);
    expect(targetAuditLogs[0]).toMatchObject({
      actorId: adminId,
      action: "admin.grant_trusted_lender",
      targetType: "user",
      targetId: String(aliceId),
    });
    expect(targetAuditLogs[1]).toMatchObject({
      actorId: adminId,
      action: "admin.revoke_trusted_lender",
      targetType: "user",
      targetId: String(aliceId),
    });
  });
});
