"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { UserSync } from "@/components/providers/UserSync";
import { api } from "../../../convex/_generated/api";

const NAV_ITEMS = [
  { href: "/tools", label: "Tools" },
  { href: "/my-listings", label: "My Listings" },
  { href: "/my-requests", label: "My Requests" },
  { href: "/incoming", label: "Incoming" },
] as const;

export default function AuthenticatedLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const currentUser = useQuery(api.users.current);

  return (
    <div className="flex min-h-screen flex-col">
      <UserSync />
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-8">
            <Link href="/tools" className="text-lg font-bold tracking-tight text-slate-900">
              LendLoop
            </Link>
            <nav aria-label="Main navigation" className="flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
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
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                    pathname === "/admin" || pathname.startsWith("/admin/")
                      ? "bg-amber-600 text-white"
                      : "text-amber-700 hover:bg-amber-50"
                  }`}
                >
                  Admin
                </Link>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {currentUser && (
              <span className="hidden text-xs text-slate-500 sm:inline">
                Signed in as <strong className="text-slate-800">{currentUser.name}</strong> (
                {currentUser.role})
              </span>
            )}
            <UserButton />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">{children}</main>
    </div>
  );
}
