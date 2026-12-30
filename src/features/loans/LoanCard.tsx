import type { ReactNode } from "react";
import type { LoanViewItem } from "../../../convex/loans";
import { LoanStatusBadge } from "./LoanStatusBadge";

function formatAutomationSummary(
  summary: NonNullable<LoanViewItem["lastAutomationSummary"]>,
): string {
  const typeLabel =
    summary.type === "reminder"
      ? "Overdue reminder"
      : summary.type === "notify"
        ? "Notification"
        : "Automation error";

  if (summary.status === "sent" && summary.sentAt) {
    const dateLabel = new Date(summary.sentAt).toISOString().slice(0, 10);
    return `${typeLabel} sent on ${dateLabel}`;
  }
  if (summary.status === "failed") {
    return `${typeLabel} failed`;
  }
  if (summary.status === "reserved") {
    return `${typeLabel} in progress`;
  }
  return `${typeLabel} pending`;
}

export function LoanCard({
  loan,
  perspective,
  actions,
}: {
  loan: LoanViewItem;
  perspective: "borrower" | "lender";
  actions?: ReactNode;
}) {
  const highlightBorder = loan.isOverdue
    ? "border-red-300 bg-white"
    : loan.status === "pending" && perspective === "lender"
      ? "border-amber-300 bg-white"
      : "border-slate-200 bg-white";

  return (
    <li className={`flex flex-col gap-3 rounded-xl border p-4 shadow-xs ${highlightBorder}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">{loan.tool.name}</h2>
            {loan.tool.isRemoved ? (
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
                Listing removed
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">{loan.tool.category}</p>
        </div>

        <LoanStatusBadge status={loan.status} isOverdue={loan.isOverdue} />
      </div>

      <dl className="grid gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 sm:grid-cols-2">
        <div>
          <dt className="font-medium text-slate-500">Loan period (UTC)</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">
            {loan.startDate} to {loan.endDate}
          </dd>
        </div>

        <div>
          <dt className="font-medium text-slate-500">
            {perspective === "borrower" ? "Lender" : "Borrower"}
          </dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
            {perspective === "borrower" ? (
              <>
                <span>{loan.owner.name}</span>
                {loan.owner.isTrustedLender ? (
                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-800">
                    Trusted Lender
                  </span>
                ) : null}
              </>
            ) : (
              <span>{loan.borrower.name}</span>
            )}
          </dd>
        </div>
      </dl>

      {loan.returnedAt ? (
        <p className="text-xs text-slate-500">
          Returned on {new Date(loan.returnedAt).toISOString().slice(0, 10)} (UTC)
        </p>
      ) : null}

      {loan.lastAutomationSummary ? (
        <p className="text-xs text-slate-500">
          Last update: {formatAutomationSummary(loan.lastAutomationSummary)}
        </p>
      ) : null}

      {actions ? <div className="mt-auto pt-1">{actions}</div> : null}
    </li>
  );
}
