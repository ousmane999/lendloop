"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { todayUtc } from "../../../convex/lib/dates";
import { getErrorMessage } from "@/lib/errors";

export interface RequestableTool {
  _id: Id<"tools">;
  name: string;
  category: string;
  ownerName: string;
  isAvailable: boolean;
}

function addDaysUtc(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days));
  return todayUtc(dt);
}

function LoanRequestBody({
  tool,
  onClose,
  onSubmit,
}: {
  tool: RequestableTool;
  onClose: () => void;
  onSubmit: (args: { toolId: Id<"tools">; startDate: string; endDate: string }) => Promise<void>;
}) {
  const ids = useId();
  const today = todayUtc();
  const defaultStart = tool.isAvailable ? today : addDaysUtc(today, 1);
  const defaultEnd = addDaysUtc(defaultStart, 2);

  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startId = `${ids}-start`;
  const endId = `${ids}-end`;
  const hintId = `${ids}-hint`;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!startDate || !endDate) {
      setError("Please select both a start date and an end date.");
      return;
    }
    if (startDate < today) {
      setError("Start date cannot be in the past (UTC).");
      return;
    }
    if (endDate < startDate) {
      setError("End date cannot be earlier than start date.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        toolId: tool._id,
        startDate,
        endDate,
      });
    } catch (err) {
      setError(getErrorMessage(err));
      setSubmitting(false);
    }
  }

  const inputClass =
    "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 shadow-xs";

  return (
    <form onSubmit={handleSubmit} className="space-y-4 p-5 sm:p-6" noValidate>
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Request loan</h2>
        <p className="mt-1 text-sm text-slate-600">
          Borrow <strong className="text-slate-900">{tool.name}</strong> ({tool.category}) from{" "}
          <strong className="text-slate-900">{tool.ownerName}</strong>.
        </p>
      </div>

      {!tool.isAvailable ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          This tool is currently on an active loan. Choose future dates that do not overlap the
          current loan.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {error}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={startId} className="block text-sm font-medium text-slate-800">
            Start date (UTC)
          </label>
          <input
            id={startId}
            type="date"
            required
            autoFocus
            min={today}
            value={startDate}
            aria-describedby={hintId}
            onChange={(event) => {
              const nextStart = event.target.value;
              setStartDate(nextStart);
              if (nextStart && endDate < nextStart) {
                setEndDate(nextStart);
              }
            }}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor={endId} className="block text-sm font-medium text-slate-800">
            End date (UTC)
          </label>
          <input
            id={endId}
            type="date"
            required
            min={startDate || today}
            value={endDate}
            aria-describedby={hintId}
            onChange={(event) => setEndDate(event.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      <p id={hintId} className="text-xs text-slate-500">
        Dates are evaluated in UTC (YYYY-MM-DD). Current UTC date: {today}.
      </p>

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {submitting ? "Sending request..." : "Send loan request"}
        </button>
      </div>
    </form>
  );
}

/**
 * Keyboard-accessible native <dialog> for requesting a tool loan.
 */
export function LoanRequestDialog({
  tool,
  onClose,
  onSubmit,
}: {
  tool: RequestableTool | null;
  onClose: () => void;
  onSubmit: (args: { toolId: Id<"tools">; startDate: string; endDate: string }) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const open = tool !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-label={tool ? `Request loan for ${tool.name}` : "Request loan"}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl p-0 shadow-xl backdrop:bg-black/40"
    >
      {tool ? <LoanRequestBody tool={tool} onClose={onClose} onSubmit={onSubmit} /> : null}
    </dialog>
  );
}
