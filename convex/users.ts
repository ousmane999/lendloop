import { mutation, query } from "./_generated/server";

/**
 * Stores or updates the authenticated user's profile from the verified Clerk JWT.
 * Security rule: newly created users ALWAYS receive role "user" and isTrustedLender false.
 * No public function can ever escalate a user's role to "admin".
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new Error("Unauthorized: valid authentication token required.");
    }

    const clerkId = identity.subject;
    const email = identity.email ?? "";
    const name =
      identity.name ??
      ([identity.givenName, identity.familyName].filter(Boolean).join(" ") ||
        (email ? (email.split("@")[0] ?? "Neighbor") : "Neighbor"));

    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();

    if (existing) {
      if (existing.name !== name || (email && existing.email !== email)) {
        await ctx.db.patch(existing._id, {
          name,
          ...(email ? { email } : {}),
        });
      }
      return existing._id;
    }

    return await ctx.db.insert("users", {
      clerkId,
      name,
      email,
      role: "user",
      isTrustedLender: false,
    });
  },
});

/**
 * Returns the authenticated user's Convex profile, or null if unauthenticated / not yet stored.
 */
export const current = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }

    return await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();
  },
});
