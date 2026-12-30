"use client";

import { useId, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "../../../convex/_generated/dataModel";
import type { AdminToolItem, AdminUserItem } from "../../../convex/admin";
import type { LoanViewItem } from "../../../convex/loans";
import { AlertBanner, EmptyState, LoadingState } from "@/components/ui/StatusFeedback";
import { LoanStatusBadge } from "@/features/loans/LoanStatusBadge";
import { ConfirmDialog } from "@/features/tools/ConfirmDialog";
import { getErrorMessage } from "@/lib/errors";
import { api } from "../../../convex/_generated/api";

type AdminTab = "loans" | "listings" | "users" | "automation";
type LoanFilter = "all" | "overdue" | "approved" | "pending" | "returned";
type Banner = { kind: "success" | "error"; message: string } | null;

function AdminLoanCard({ loan }: { loan: LoanViewItem }) {
  return (
    <li
      className={`flex flex-col gap-3 rounded-xl border bg-white p-4 shadow-xs ${
        loan.isOverdue ? "border-red-300" : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900">{loan.tool.name}</h3>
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

      <dl className="grid gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 sm:grid-cols-3">
        <div>
          <dt className="font-medium text-slate-500">Period (UTC)</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">
            {loan.startDate} to {loan.endDate}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">Lender</dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-1 font-semibold text-slate-900">
            <span>{loan.owner.name}</span>
            {loan.owner.isTrustedLender ? (
              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-800">
                Trusted
              </span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">Borrower</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">{loan.borrower.name}</dd>
        </div>
      </dl>

      {loan.returnedAt ? (
        <p className="text-xs text-slate-500">
          Returned on {new Date(loan.returnedAt).toISOString().slice(0, 10)} (UTC)
        </p>
      ) : null}
    </li>
  );
}

export function AdminDashboard() {
  const ids = useId();
  const loanFilterId = `${ids}-loan-filter`;

  const [activeTab, setActiveTab] = useState<AdminTab>("loans");
  const [loanFilter, setLoanFilter] = useState<LoanFilter>("all");
  const [toolToRemove, setToolToRemove] = useState<AdminToolItem | null>(null);
  const [busyUserId, setBusyUserId] = useState<Id<"users"> | null>(null);
  const [banner, setBanner] = useState<Banner>(null);

  const allLoans = useQuery(api.admin.allLoans);
  const allTools = useQuery(api.admin.listTools);
  const allUsers = useQuery(api.admin.listUsers);
  const automationIssues = useQuery(api.admin.listAutomationIssues);

  const adminRemoveTool = useMutation(api.admin.removeTool);
  const adminSetTrusted = useMutation(api.admin.setTrusted);

  const filteredLoans =
    allLoans?.filter((loan) => {
      if (loanFilter === "all") return true;
      if (loanFilter === "overdue") return loan.isOverdue;
      return loan.status === loanFilter;
    }) ?? [];

  const overdueCount = allLoans?.filter((l) => l.isOverdue).length ?? 0;

  async function handleToggleTrusted(user: AdminUserItem) {
    const nextValue = !user.isTrustedLender;
    setBusyUserId(user._id);
    setBanner(null);
    try {
      await adminSetTrusted({
        userId: user._id,
        isTrustedLender: nextValue,
      });
      setBanner({
        kind: "success",
        message: nextValue
          ? `Granted Trusted Lender status to ${user.name}.`
          : `Revoked Trusted Lender status from ${user.name}.`,
      });
    } catch (err) {
      setBanner({ kind: "error", message: getErrorMessage(err) });
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Administration</h1>
        <p className="mt-1 text-sm text-slate-600">
          Monitor neighborhood loans, moderate active listings, and manage Trusted Lender badges.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Administration sections"
        className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "loans"}
          onClick={() => setActiveTab("loans")}
          className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
            activeTab === "loans"
              ? "bg-slate-900 text-white"
              : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          All Loans {allLoans ? `(${allLoans.length})` : ""}
          {overdueCount > 0 ? (
            <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">
              {overdueCount} overdue
            </span>
          ) : null}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "listings"}
          onClick={() => setActiveTab("listings")}
          className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
            activeTab === "listings"
              ? "bg-slate-900 text-white"
              : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          Listings Moderation {allTools ? `(${allTools.length})` : ""}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "users"}
          onClick={() => setActiveTab("users")}
          className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
            activeTab === "users"
              ? "bg-slate-900 text-white"
              : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          Trusted Lenders {allUsers ? `(${allUsers.length})` : ""}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "automation"}
          onClick={() => setActiveTab("automation")}
          className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
            activeTab === "automation"
              ? "bg-slate-900 text-white"
              : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          Automation & Errors {automationIssues ? `(${automationIssues.length})` : ""}
          {automationIssues && automationIssues.length > 0 ? (
            <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">
              {automationIssues.length}
            </span>
          ) : null}
        </button>
      </div>

      {banner ? (
        <AlertBanner variant={banner.kind} onDismiss={() => setBanner(null)}>
          {banner.message}
        </AlertBanner>
      ) : null}

      {activeTab === "loans" ? (
        <section aria-label="All neighborhood loans" className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="sm:w-64">
              <label htmlFor={loanFilterId} className="block text-sm font-medium text-slate-800">
                Filter by status
              </label>
              <select
                id={loanFilterId}
                value={loanFilter}
                onChange={(event) => setLoanFilter(event.target.value as LoanFilter)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900"
              >
                <option value="all">All loans</option>
                <option value="overdue">Overdue only</option>
                <option value="approved">Approved (active)</option>
                <option value="pending">Pending</option>
                <option value="returned">Returned</option>
              </select>
            </div>
            {loanFilter !== "all" ? (
              <button
                type="button"
                onClick={() => setLoanFilter("all")}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Show all loans
              </button>
            ) : null}
          </div>

          {allLoans === undefined ? (
            <LoadingState label="Loading all loans..." />
          ) : filteredLoans.length === 0 ? (
            <EmptyState
              title={
                loanFilter === "all"
                  ? "No loans recorded on the platform yet"
                  : "No loans match the selected status filter"
              }
              description={
                loanFilter === "all"
                  ? "Loans between neighbors will appear here automatically."
                  : "Select another status filter to view other loans."
              }
            />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {filteredLoans.map((loan) => (
                <AdminLoanCard key={loan._id} loan={loan} />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {activeTab === "listings" ? (
        <section aria-label="Active tool listings moderation" className="space-y-4">
          {allTools === undefined ? (
            <LoadingState label="Loading active listings..." />
          ) : allTools.length === 0 ? (
            <EmptyState
              title="No active tool listings"
              description="There are currently no published listings to moderate."
            />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {allTools.map((tool) => (
                <li
                  key={tool._id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900">{tool.name}</h3>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        tool.isAvailable
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {tool.isAvailable ? "Available" : "On loan"}
                    </span>
                  </div>

                  <p className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
                      {tool.category}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
                      Condition: {tool.condition}
                    </span>
                  </p>

                  <p className="text-sm text-slate-700">{tool.description}</p>

                  <p className="text-xs text-slate-600">
                    Owner: <strong className="text-slate-800">{tool.owner.name}</strong>
                    {tool.pendingLoansCount > 0 ? ` · ${tool.pendingLoansCount} pending` : ""}
                    {tool.activeApprovedLoansCount > 0
                      ? ` · ${tool.activeApprovedLoansCount} active loan`
                      : ""}
                  </p>

                  <div className="mt-auto pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setBanner(null);
                        setToolToRemove(tool);
                      }}
                      className="w-full rounded-lg border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
                    >
                      Remove listing
                      <span className="sr-only"> {tool.name}</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {activeTab === "users" ? (
        <section aria-label="Trusted Lender management" className="space-y-4">
          {allUsers === undefined ? (
            <LoadingState label="Loading neighbors..." />
          ) : allUsers.length === 0 ? (
            <EmptyState title="No registered users yet" />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {allUsers.map((user) => {
                const isBusy = busyUserId === user._id;
                return (
                  <li
                    key={user._id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900">{user.name}</h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Role: <span className="font-medium text-slate-700">{user.role}</span> ·{" "}
                          {user.activeToolsCount}{" "}
                          {user.activeToolsCount === 1 ? "active listing" : "active listings"}
                        </p>
                      </div>
                      {user.isTrustedLender ? (
                        <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                          Trusted Lender
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-auto pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleTrusted(user)}
                        className={`w-full rounded-lg px-3 py-2 text-sm font-semibold transition disabled:opacity-60 ${
                          user.isTrustedLender
                            ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                            : "bg-slate-900 text-white hover:bg-slate-800"
                        }`}
                      >
                        {isBusy
                          ? "Saving..."
                          : user.isTrustedLender
                            ? "Revoke Trusted Lender"
                            : "Grant Trusted Lender"}
                        <span className="sr-only"> for {user.name}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {activeTab === "automation" ? (
        <section aria-label="Automation health and n8n errors" className="space-y-4">
          {automationIssues === undefined ? (
            <LoadingState label="Loading automation status..." />
          ) : automationIssues.length === 0 ? (
            <EmptyState
              title="No automation errors recorded"
              description="Failed webhook deliveries and errors reported by the n8n error workflow will appear here."
            />
          ) : (
            <ul className="space-y-3">
              {automationIssues.map((issue) => (
                <li
                  key={issue._id}
                  className="rounded-xl border border-red-200 bg-white p-4 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {issue.eventKey}
                    </span>
                    <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                      {issue.type.toUpperCase()} · {issue.status} (attempts: {issue.attempts})
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-red-800">
                    {issue.lastError ?? "No error details recorded."}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Recorded at {new Date(issue.createdAt).toISOString()}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <ConfirmDialog
        open={toolToRemove !== null}
        title="Remove this listing as administrator?"
        message={
          toolToRemove
            ? `"${toolToRemove.name}" (by ${toolToRemove.owner.name}) will be hidden from the catalog and any pending loan requests will be cancelled. Active approved loans will remain returnable by the owner.`
            : ""
        }
        confirmLabel="Remove listing"
        onCancel={() => setToolToRemove(null)}
        onConfirm={async () => {
          if (!toolToRemove) {
            return;
          }
          try {
            const removedName = toolToRemove.name;
            const res = await adminRemoveTool({ toolId: toolToRemove._id });
            setToolToRemove(null);
            setBanner({
              kind: "success",
              message:
                res.cancelledPendingCount > 0
                  ? `Removed "${removedName}" and cancelled ${res.cancelledPendingCount} pending request(s).`
                  : `Removed "${removedName}".`,
            });
          } catch (err) {
            throw new Error(getErrorMessage(err));
          }
        }}
      />
    </div>
  );
}
