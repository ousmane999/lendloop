"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { LoadingState } from "@/components/ui/StatusFeedback";
import { AdminDashboard } from "@/features/admin/AdminDashboard";
import { api } from "../../../../convex/_generated/api";

export default function AdminPage() {
  const currentUser = useQuery(api.users.current);

  if (currentUser === undefined) {
    return <LoadingState label="Verifying administrator permissions..." />;
  }

  // UI guard: regular users who navigate directly to /admin never invoke admin.* queries
  // (and even if called directly via API, every admin.* function enforces requireAdmin in Convex).
  if (!currentUser || currentUser.role !== "admin") {
    return (
      <div
        role="alert"
        className="mx-auto max-w-lg rounded-xl border border-amber-200 bg-amber-50 p-6 text-center"
      >
        <h1 className="text-lg font-bold text-amber-950">Administrator privileges required</h1>
        <p className="mt-2 text-sm text-amber-900">
          Your account does not have permission to access the administration area.
        </p>
        <div className="mt-4">
          <Link
            href="/tools"
            className="inline-flex rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Back to neighborhood tools
          </Link>
        </div>
      </div>
    );
  }

  return <AdminDashboard />;
}
