"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { QueryErrorBoundary } from "@/components/ui/QueryErrorBoundary";
import { LoadingState } from "@/components/ui/StatusFeedback";
import { useAccountSync } from "@/components/providers/UserSync";
import { api } from "../../../convex/_generated/api";

const NAV_ITEMS = [
  { href: "/tools", label: "Tools" },
  { href: "/my-listings", label: "My Listings" },
  { href: "/my-requests", label: "My Requests" },
  { href: "/incoming", label: "Incoming" },
] as const;

export default function AuthenticatedLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isAuthLoading, isAuthenticated, syncError, retrySync } = useAccountSync();
  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip");

  function renderMainContent() {
    if (syncError) {
      return (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm">
          <h2 className="text-base font-semibold text-red-900">
            Could not set up your account profile
          </h2>
          <p className="mt-1 text-red-800">{syncError}</p>
          <button
            type="button"
            onClick={retrySync}
            className="mt-4 rounded-lg bg-red-700 px-4 py-2 font-medium text-white hover:bg-red-800"
          >
            Retry
          </button>
        </div>
      );
    }

    if (!isAuthLoading && !isAuthenticated) {
      return (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm">
          <h2 className="text-base font-semibold text-red-900">
            Authentication session unavailable
          </h2>
          <p className="mt-1 text-red-800">
            Your Convex session could not be verified. Check your connection or reload the page.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg bg-red-700 px-4 py-2 font-medium text-white hover:bg-red-800"
          >
            Retry
          </button>
        </div>
      );
    }

    if (currentUser) {
      return children;
    }

    return <LoadingState label="Setting up your account..." rows={3} />;
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/tools" className="text-lg font-bold tracking-tight text-slate-900">
            LendLoop
          </Link>

          <div className="order-2 flex items-center gap-3 sm:order-3">
            {currentUser && (
              <span className="hidden text-xs text-slate-500 md:inline">
                Signed in as <strong className="text-slate-800">{currentUser.name}</strong> (
                {currentUser.role})
              </span>
            )}
            <UserButton />
          </div>

          <nav
            aria-label="Main navigation"
            className="order-3 flex w-full flex-wrap items-center gap-1 sm:order-2 sm:w-auto"
          >
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-md px-3 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            {currentUser?.role === "admin" && (
              <Link
                href="/admin"
                aria-current={pathname.startsWith("/admin") ? "page" : undefined}
                className={`rounded-md px-3 py-2 text-sm font-medium transition ${
                  pathname.startsWith("/admin")
                    ? "bg-amber-600 text-white"
                    : "text-amber-700 hover:bg-amber-50"
                }`}
              >
                Admin
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <QueryErrorBoundary>{renderMainContent()}</QueryErrorBoundary>
      </main>
    </div>
  );
}
