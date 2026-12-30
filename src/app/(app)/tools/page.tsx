"use client";

import { useConvexAuth, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";

export default function ToolsCatalogPage() {
  const { isLoading: authLoading, isAuthenticated } = useConvexAuth();
  const currentUser = useQuery(api.users.current);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Neighborhood Tools</h1>
        <p className="mt-1 text-sm text-slate-600">
          Browse and filter tools shared by your neighbors.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Authentication & Convex Session Status
        </h2>
        {authLoading || currentUser === undefined ? (
          <p className="mt-3 text-sm text-slate-600">Loading authenticated Convex session...</p>
        ) : !isAuthenticated ? (
          <p className="mt-3 text-sm text-red-600">
            Convex session is not authenticated. Check CLERK_JWT_ISSUER_DOMAIN and Clerk Convex
            integration.
          </p>
        ) : currentUser === null ? (
          <p className="mt-3 text-sm text-slate-600">Syncing your profile to Convex...</p>
        ) : (
          <div className="mt-3 space-y-1 text-sm text-slate-700">
            <p className="font-medium text-emerald-700">
              Clerk + Convex end-to-end authentication verified.
            </p>
            <p>
              Name: <strong>{currentUser.name}</strong>
            </p>
            <p>
              Email:{" "}
              <strong>
                {currentUser.email ??
                  "Not present in Clerk JWT (optional — notifications skip email if unset)"}
              </strong>
            </p>
            <p>
              Role: <strong>{currentUser.role}</strong>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
