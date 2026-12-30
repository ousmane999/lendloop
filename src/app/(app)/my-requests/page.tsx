"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { LoanViewItem } from "../../../../convex/loans";
import { AlertBanner, EmptyState, LoadingState } from "@/components/ui/StatusFeedback";
import { LoanCard } from "@/features/loans/LoanCard";
import { ConfirmDialog } from "@/features/tools/ConfirmDialog";
import { getErrorMessage } from "@/lib/errors";
import { api } from "../../../../convex/_generated/api";

type Banner = { kind: "success" | "error"; message: string } | null;

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.mine);
  const cancelLoan = useMutation(api.loans.cancel);

  const [loanToCancel, setLoanToCancel] = useState<LoanViewItem | null>(null);
  const [banner, setBanner] = useState<Banner>(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Loan Requests</h1>
          <p className="mt-1 text-sm text-slate-600">
            Track the tools you have requested to borrow and cancel pending requests if your plans
            change.
          </p>
        </div>
        <Link
          href="/tools"
          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
        >
          Browse tools
        </Link>
      </div>

      {banner ? (
        <AlertBanner variant={banner.kind} onDismiss={() => setBanner(null)}>
          {banner.message}
        </AlertBanner>
      ) : null}

      {loans === undefined ? (
        <LoadingState label="Loading your loan requests..." />
      ) : loans.length === 0 ? (
        <EmptyState
          title="You have not requested any loans yet"
          description="Browse neighborhood tools and request dates when you need one."
          action={
            <Link
              href="/tools"
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Browse tools
            </Link>
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {loans.map((loan) => (
            <LoanCard
              key={loan._id}
              loan={loan}
              perspective="borrower"
              actions={
                loan.status === "pending" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBanner(null);
                      setLoanToCancel(loan);
                    }}
                    className="w-full rounded-lg border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
                  >
                    Cancel request
                    <span className="sr-only"> for {loan.tool.name}</span>
                  </button>
                ) : null
              }
            />
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={loanToCancel !== null}
        title="Cancel this loan request?"
        message={
          loanToCancel
            ? `Cancel your pending request for "${loanToCancel.tool.name}" (${loanToCancel.startDate} to ${loanToCancel.endDate})?`
            : ""
        }
        confirmLabel="Cancel request"
        onCancel={() => setLoanToCancel(null)}
        onConfirm={async () => {
          if (!loanToCancel) {
            return;
          }
          try {
            await cancelLoan({ loanId: loanToCancel._id });
            setLoanToCancel(null);
            setBanner({ kind: "success", message: "Loan request cancelled." });
          } catch (err) {
            throw new Error(getErrorMessage(err));
          }
        }}
      />
    </div>
  );
}
