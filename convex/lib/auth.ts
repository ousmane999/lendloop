import { ConvexError } from "convex/values";
import type { UserIdentity } from "convex/server";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type AuthCtx = QueryCtx | MutationCtx;

/**
 * Public-safe user projection: NEVER exposes clerkId or email of another user.
 */
export interface PublicUserSummary {
  _id: Doc<"users">["_id"];
  name: string;
  isTrustedLender: boolean;
}

export function toPublicUserSummary(user: Doc<"users">): PublicUserSummary {
  return {
    _id: user._id,
    name: user.name,
    isTrustedLender: user.isTrustedLender,
  };
}

/**
 * Reads the verified JWT identity from Convex's auth context.
 * Identity always comes from the Clerk JWT, never from client arguments.
 */
export async function requireIdentity(ctx: AuthCtx): Promise<UserIdentity> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("Unauthorized: valid authentication token required.");
  }
  return identity;
}

/**
 * Looks up the authenticated user's profile in Convex, or returns null if unauthenticated
 * or not yet synced via users.store.
 */
export async function getOptionalCurrentUser(ctx: AuthCtx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return null;
  }

  return await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
    .unique();
}

/**
 * Requires an authenticated caller with a stored user profile in Convex.
 */
export async function requireCurrentUser(ctx: AuthCtx): Promise<Doc<"users">> {
  const identity = await requireIdentity(ctx);

  const user = await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
    .unique();

  if (!user) {
    throw new ConvexError("Unauthorized: user profile not initialized. Call users.store first.");
  }

  return user;
}

/**
 * Requires an authenticated caller whose role in Convex DB is "admin".
 * Role is ALWAYS read from the Convex users table, never from client arguments or unverified claims.
 */
export async function requireAdmin(ctx: AuthCtx): Promise<Doc<"users">> {
  const user = await requireCurrentUser(ctx);
  if (user.role !== "admin") {
    throw new ConvexError("Forbidden: administrator privileges required.");
  }
  return user;
}

/**
 * Verifies that the caller owns the given tool.
 */
export function assertToolOwner(tool: Doc<"tools">, caller: Doc<"users">): void {
  if (tool.ownerId !== caller._id) {
    throw new ConvexError("Forbidden: only the tool owner can perform this action.");
  }
}

/**
 * Verifies that the caller is the lender (owner) on the given loan.
 */
export function assertLoanOwner(loan: Doc<"loans">, caller: Doc<"users">): void {
  if (loan.ownerId !== caller._id) {
    throw new ConvexError("Forbidden: only the tool owner can manage this loan.");
  }
}

/**
 * Verifies that the caller is the borrower on the given loan.
 */
export function assertLoanBorrower(loan: Doc<"loans">, caller: Doc<"users">): void {
  if (loan.borrowerId !== caller._id) {
    throw new ConvexError("Forbidden: only the borrower can perform this action.");
  }
}
