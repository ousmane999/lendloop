import type { LoanViewItem } from "../../../convex/loans";

const STATUS_CONFIG: Record<LoanViewItem["status"], { label: string; className: string }> = {
  pending: {
    label: "Pending",
    className: "bg-amber-100 text-amber-800",
  },
  approved: {
    label: "Approved",
    className: "bg-emerald-100 text-emerald-800",
  },
  declined: {
    label: "Declined",
    className: "bg-slate-200 text-slate-700",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-slate-200 text-slate-700",
  },
  returned: {
    label: "Returned",
    className: "bg-sky-100 text-sky-800",
  },
};

export function LoanStatusBadge({
  status,
  isOverdue,
}: {
  status: LoanViewItem["status"];
  isOverdue: boolean;
}) {
  const base = STATUS_CONFIG[status];

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${base.className}`}>
        {base.label}
      </span>
      {isOverdue ? (
        <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
          Overdue
        </span>
      ) : null}
    </span>
  );
}
