import Link from "next/link";
import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { QueryErrorBoundary } from "@/components/ui/QueryErrorBoundary";
import { PublicToolsDirectory } from "@/features/tools/PublicToolsDirectory";

export default function PublicHomePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="text-xl font-bold tracking-tight text-slate-900">
            LendLoop
          </Link>
          <div className="flex items-center gap-3">
            <Show when="signed-out">
              <SignInButton mode="modal">
                <button
                  type="button"
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
                >
                  Sign in
                </button>
              </SignInButton>
              <SignUpButton mode="modal">
                <button
                  type="button"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                >
                  Get started
                </button>
              </SignUpButton>
            </Show>
            <Show when="signed-in">
              <Link
                href="/tools"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
              >
                Open catalog
              </Link>
              <UserButton />
            </Show>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-6 py-16">
        <div className="max-w-2xl space-y-6">
          <span className="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
            Neighborhood Tool Lending Board
          </span>
          <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
            Share tools with neighbors you trust.
          </h1>
          <p className="text-lg text-slate-600">
            Browse available tools in your community, request a loan for clear dates, and let
            automated reminders keep every return right on schedule.
          </p>

          <div className="flex flex-wrap items-center gap-4 pt-2">
            <Show when="signed-out">
              <SignInButton mode="modal">
                <button
                  type="button"
                  className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
                >
                  Sign in to borrow or list tools
                </button>
              </SignInButton>
            </Show>
            <Show when="signed-in">
              <Link
                href="/tools"
                className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Browse neighborhood tools
              </Link>
            </Show>
          </div>
        </div>

        <section className="mt-16" aria-labelledby="available-tools-heading">
          <h2 id="available-tools-heading" className="text-lg font-semibold text-slate-900">
            Available tools
          </h2>
          <p className="mb-4 mt-1 text-sm text-slate-600">
            Sign in to see details, request a loan, or list your own tools.
          </p>
          <QueryErrorBoundary>
            <PublicToolsDirectory />
          </QueryErrorBoundary>
        </section>
      </main>
    </div>
  );
}
