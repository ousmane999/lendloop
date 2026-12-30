"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { todayUtc } from "../../../../convex/lib/dates";
import type { LoanViewItem } from "../../../../convex/loans";
import { AlertBanner, EmptyState, LoadingState } from "@/components/ui/StatusFeedback";
import { LoanCard } from "@/features/loans/LoanCard";
import { getErrorMessage } from "@/lib/errors";
import { api } from "../../../../convex/_generated/api";

type Banner = { kind: "success" | "error"; message: string } | null;

export default function IncomingRequestsPage() {
  const loans = useQuery(api.loans.incoming);
  const approveLoan = useMutation(api.loans.approve);
  const declineLoan = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);

  const [busyLoanId, setBusyLoanId] = useState<Id<"loans"> | null>(null);
  const [banner, setBanner] = useState<Banner>(null);

  const today = todayUtc();

  async function runAction(
    loan: LoanViewItem,
    action: () => Promise<unknown>,
    successMessage: string,
  ) {
    setBusyLoanId(loan._id);
    setBanner(null);
    try {
      await action();
      setBanner({ kind: "success", message: successMessage });
    } catch (err) {
      setBanner({ kind: "error", message: getErrorMessage(err) });
    } finally {
      setBusyLoanId(null);
    }
  }

  function renderActions(loan: LoanViewItem) {
    const isBusy = busyLoanId === loan._id;

    if (loan.status === "pending") {
      return (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              void runAction(
                loan,
                () => approveLoan({ loanId: loan._id }),
                `Approved loan for "${loan.tool.name}".`,
              )
            }
            className="flex-1 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {isBusy ? "Working..." : "Approve"}
            <span className="sr-only"> loan for {loan.tool.name}</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              void runAction(
                loan,
                () => declineLoan({ loanId: loan._id }),
                `Declined loan request for "${loan.tool.name}".`,
              )
            }
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
          >
            Decline
            <span className="sr-only"> loan for {loan.tool.name}</span>
          </button>
        </div>
      );
    }

    if (loan.status === "approved") {
      const hasStarted = loan.startDate <= today;
      return (
        <div className="space-y-1.5">
          {!hasStarted ? (
            <p className="text-xs text-slate-500">
              Can be marked returned once the loan starts on {loan.startDate} (UTC).
            </p>
          ) : null}
          <button
            type="button"
            disabled={isBusy || !hasStarted}
            onClick={() =>
              void runAction(
                loan,
                () => markReturned({ loanId: loan._id }),
                `Marked "${loan.tool.name}" as returned.`,
              )
            }
            className="w-full rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isBusy ? "Updating..." : "Mark as returned"}
            <span className="sr-only"> for {loan.tool.name}</span>
          </button>
        </div>
      );
    }

    return null;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Incoming Loan Requests</h1>
        <p className="mt-1 text-sm text-slate-600">
          Approve or decline requests from neighbors, and confirm when borrowed tools are returned.
        </p>
      </div>

      {banner ? (
        <AlertBanner variant={banner.kind} onDismiss={() => setBanner(null)}>
          {banner.message}
        </AlertBanner>
      ) : null}

      {loans === undefined ? (
        <LoadingState label="Loading incoming loan requests..." />
      ) : loans.length === 0 ? (
        <EmptyState
          title="No incoming loan requests yet"
          description="Requests from neighbors on your tools will appear here."
          action={
            <Link
              href="/my-listings"
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Manage my listings
            </Link>
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {loans.map((loan) => (
            <LoanCard
              key={loan._id}
              loan={loan}
              perspective="lender"
              actions={renderActions(loan)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
