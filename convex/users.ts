import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getOptionalCurrentUser, requireIdentity } from "./lib/auth";
import {
  normalizeOptionalEmail,
  recordAuditLog,
  TEXT_LIMITS,
  validateBoundedText,
} from "./lib/rules";

function deriveBoundedDisplayName(
  rawName: string | undefined,
  givenName: string | undefined,
  familyName: string | undefined,
  email: string | undefined,
): string {
  const joined = [givenName, familyName].filter(Boolean).join(" ").trim();
  const emailPrefix = email ? (email.split("@")[0] ?? "") : "";
  const candidate = (rawName?.trim() || joined || emailPrefix || "Neighbor").slice(
    0,
    TEXT_LIMITS.USER_NAME_MAX,
  );

  return validateBoundedText(candidate, "name", {
    minLength: 1,
    maxLength: TEXT_LIMITS.USER_NAME_MAX,
  });
}

/**
 * Stores or updates the authenticated user's profile from the verified Clerk JWT.
 * - Identity, name, and email ALWAYS come from the verified Clerk JWT, never from client arguments.
 * - Handles missing email claims gracefully (`email: undefined`) if Clerk session token does not include `email`,
 *   and updates `email` automatically as soon as Clerk transmits it.
 * - Newly created users ALWAYS receive `role: "user"` and `isTrustedLender: false`.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);

    const clerkId = identity.subject;
    const email = normalizeOptionalEmail(identity.email);
    const name = deriveBoundedDisplayName(
      identity.name,
      identity.givenName,
      identity.familyName,
      email,
    );

    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();

    if (existing) {
      const updates: { name?: string; email?: string } = {};
      if (existing.name !== name) {
        updates.name = name;
      }
      if (email !== undefined && existing.email !== email) {
        updates.email = email;
      }
      if (Object.keys(updates).length > 0) {
        await ctx.db.patch(existing._id, updates);
      }
      return existing._id;
    }

    return await ctx.db.insert("users", {
      clerkId,
      name,
      ...(email !== undefined ? { email } : {}),
      role: "user",
      isTrustedLender: false,
    });
  },
});

/**
 * Returns ONLY the necessary profile fields for the currently signed-in user (never exposes clerkId).
 * Also reports `hasEmail` so the UI or user can tell whether Clerk's JWT includes the email claim.
 */
export const current = query({
  args: {},
  handler: async (ctx) => {
    const user = await getOptionalCurrentUser(ctx);
    if (!user) {
      return null;
    }

    return {
      _id: user._id,
      name: user.name,
      email: user.email ?? null,
      hasEmail: Boolean(user.email),
      role: user.role,
      isTrustedLender: user.isTrustedLender,
    };
  },
});

/**
 * Internal-only CLI mutation to promote the first (or subsequent) administrator.
 * Cannot be invoked from the browser or any public Convex client.
 *
 * CLI usage:
 *   npx convex run users:bootstrapAdmin '{"clerkId":"user_..."}'
 */
export const bootstrapAdmin = internalMutation({
  args: {
    clerkId: v.string(),
  },
  handler: async (ctx, args) => {
    const clerkId = validateBoundedText(args.clerkId, "clerkId", {
      minLength: 1,
      maxLength: 128,
    });

    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();

    if (!user) {
      throw new ConvexError(
        `User with clerkId '${clerkId}' not found. Sign in to the app once so users.store creates the profile first.`,
      );
    }

    if (user.role !== "admin") {
      await ctx.db.patch(user._id, { role: "admin" });
      await recordAuditLog(ctx, {
        actorId: user._id,
        action: "user.bootstrap_admin",
        targetType: "user",
        targetId: String(user._id),
      });
    }

    return {
      _id: user._id,
      name: user.name,
      role: "admin" as const,
    };
  },
});
