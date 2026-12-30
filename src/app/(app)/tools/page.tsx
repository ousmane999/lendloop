"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { AlertBanner, EmptyState, LoadingState } from "@/components/ui/StatusFeedback";
import { LoanRequestDialog, type RequestableTool } from "@/features/loans/LoanRequestDialog";
import { TOOL_CATEGORIES, type ToolCategory } from "../../../../convex/lib/toolConstants";
import { api } from "../../../../convex/_generated/api";

type CatalogTool = FunctionReturnType<typeof api.tools.list>[number];

function ToolCard({
  tool,
  onRequestLoan,
}: {
  tool: CatalogTool;
  onRequestLoan: (target: RequestableTool) => void;
}) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">{tool.name}</h2>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
            tool.isAvailable ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
          }`}
        >
          {tool.isAvailable ? "Available" : "Currently on loan"}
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

      <div className="mt-auto space-y-3 pt-1">
        <p className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          {tool.isOwnTool ? (
            <>
              <span className="font-semibold text-slate-800">Your listing</span>
              <Link href="/my-listings" className="underline">
                Manage
              </Link>
            </>
          ) : (
            <>
              <span>
                Lent by <strong className="text-slate-800">{tool.owner.name}</strong>
              </span>
              {tool.owner.isTrustedLender ? (
                <span className="rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-800">
                  Trusted Lender
                </span>
              ) : null}
            </>
          )}
        </p>

        {!tool.isOwnTool ? (
          <button
            type="button"
            onClick={() =>
              onRequestLoan({
                _id: tool._id,
                name: tool.name,
                category: tool.category,
                ownerName: tool.owner.name,
                isAvailable: tool.isAvailable,
              })
            }
            className="w-full rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
          >
            {tool.isAvailable ? "Request loan" : "Request future dates"}
          </button>
        ) : null}
      </div>
    </li>
  );
}

export default function ToolsCatalogPage() {
  const ids = useId();
  const categoryId = `${ids}-category`;
  const availableId = `${ids}-available`;

  const [category, setCategory] = useState<ToolCategory | "">("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [selectedTool, setSelectedTool] = useState<RequestableTool | null>(null);
  const [successToolName, setSuccessToolName] = useState<string | null>(null);

  const filtersActive = category !== "" || onlyAvailable;

  const tools = useQuery(api.tools.list, {
    category: category === "" ? undefined : category,
    onlyAvailable: onlyAvailable ? true : undefined,
  });
  const requestLoan = useMutation(api.loans.request);

  function resetFilters() {
    setCategory("");
    setOnlyAvailable(false);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Neighborhood Tools</h1>
        <p className="mt-1 text-sm text-slate-600">
          Browse tools shared by your neighbors and request a loan for clear UTC dates.
        </p>
      </div>

      {successToolName ? (
        <AlertBanner variant="success" onDismiss={() => setSuccessToolName(null)}>
          Loan request sent for <strong>{successToolName}</strong>.{" "}
          <Link href="/my-requests" className="font-semibold underline">
            Track it in My Requests
          </Link>
          .
        </AlertBanner>
      ) : null}

      <form
        aria-label="Filter tools"
        onSubmit={(event) => event.preventDefault()}
        className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-end"
      >
        <div className="sm:w-64">
          <label htmlFor={categoryId} className="block text-sm font-medium text-slate-800">
            Category
          </label>
          <select
            id={categoryId}
            value={category}
            onChange={(event) => setCategory(event.target.value as ToolCategory | "")}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900"
          >
            <option value="">All categories</option>
            {TOOL_CATEGORIES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 sm:pb-2.5">
          <input
            id={availableId}
            type="checkbox"
            checked={onlyAvailable}
            onChange={(event) => setOnlyAvailable(event.target.checked)}
            className="size-5 rounded border-slate-300"
          />
          <label htmlFor={availableId} className="text-sm font-medium text-slate-800">
            Available now only
          </label>
        </div>

        {filtersActive ? (
          <button
            type="button"
            onClick={resetFilters}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 sm:ml-auto"
          >
            Reset filters
          </button>
        ) : null}
      </form>

      {tools === undefined ? (
        <LoadingState label="Loading tools..." />
      ) : tools.length === 0 ? (
        filtersActive ? (
          <EmptyState
            title="No tools match your filters"
            description="Try another category or show tools that are on loan too."
            action={
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Reset filters
              </button>
            }
          />
        ) : (
          <EmptyState
            title="No tools have been published yet"
            description="Be the first to share a tool with your neighbors."
            action={
              <Link
                href="/my-listings"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                List your first tool
              </Link>
            }
          />
        )
      ) : (
        <>
          <p className="text-sm text-slate-600" aria-live="polite">
            {tools.length} {tools.length === 1 ? "tool" : "tools"} found
          </p>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((tool) => (
              <ToolCard
                key={tool._id}
                tool={tool}
                onRequestLoan={(target) => {
                  setSuccessToolName(null);
                  setSelectedTool(target);
                }}
              />
            ))}
          </ul>
        </>
      )}

      <LoanRequestDialog
        tool={selectedTool}
        onClose={() => setSelectedTool(null)}
        onSubmit={async ({ toolId, startDate, endDate }) => {
          const requestedName = selectedTool?.name ?? "tool";
          await requestLoan({ toolId, startDate, endDate });
          setSelectedTool(null);
          setSuccessToolName(requestedName);
        }}
      />
    </div>
  );
}
