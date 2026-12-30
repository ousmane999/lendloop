"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { AlertBanner, EmptyState, LoadingState } from "@/components/ui/StatusFeedback";
import { ConfirmDialog } from "@/features/tools/ConfirmDialog";
import {
  EMPTY_TOOL_FORM,
  ToolFormDialog,
  type ToolFormValues,
} from "@/features/tools/ToolFormDialog";
import { getErrorMessage } from "@/lib/errors";
import { api } from "../../../../convex/_generated/api";

type MyTool = FunctionReturnType<typeof api.tools.mine>[number];

type FormState = { mode: "closed" } | { mode: "create" } | { mode: "edit"; tool: MyTool };

type Banner = { kind: "success" | "error"; message: string } | null;

export default function MyListingsPage() {
  const tools = useQuery(api.tools.mine);
  const createTool = useMutation(api.tools.create);
  const updateTool = useMutation(api.tools.update);
  const removeTool = useMutation(api.tools.remove);

  const [form, setForm] = useState<FormState>({ mode: "closed" });
  const [toolToRemove, setToolToRemove] = useState<MyTool | null>(null);
  const [banner, setBanner] = useState<Banner>(null);

  async function handleSubmit(values: ToolFormValues) {
    if (form.mode === "edit") {
      await updateTool({ toolId: form.tool._id, ...values });
      setBanner({ kind: "success", message: "Tool listing updated." });
    } else {
      await createTool(values);
      setBanner({ kind: "success", message: "Tool listing published." });
    }
    setForm({ mode: "closed" });
  }

  async function handleRemove() {
    if (!toolToRemove) {
      return;
    }
    await removeTool({ toolId: toolToRemove._id });
    setToolToRemove(null);
    setBanner({ kind: "success", message: "Tool listing removed." });
  }

  const formInitialValues: ToolFormValues =
    form.mode === "edit"
      ? {
          name: form.tool.name,
          category: form.tool.category,
          condition: form.tool.condition,
          description: form.tool.description,
        }
      : EMPTY_TOOL_FORM;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Listings</h1>
          <p className="mt-1 text-sm text-slate-600">
            Publish, update, and remove the tools you lend to neighbors.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setBanner(null);
            setForm({ mode: "create" });
          }}
          className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Add a tool
        </button>
      </div>

      {banner ? (
        <AlertBanner variant={banner.kind} onDismiss={() => setBanner(null)}>
          {banner.message}
        </AlertBanner>
      ) : null}

      {tools === undefined ? (
        <LoadingState label="Loading your listings..." />
      ) : tools.length === 0 ? (
        <EmptyState
          title="You have not listed any tools yet"
          description="Share a tool with your neighbors to get started."
          action={
            <button
              type="button"
              onClick={() => setForm({ mode: "create" })}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Add your first tool
            </button>
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool) => (
            <li
              key={tool._id}
              className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">{tool.name}</h2>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    tool.isAvailable
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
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

              {tool.hasActiveApprovedLoan ? (
                <p className="text-xs text-amber-800">
                  This tool cannot be removed while a loan is active.
                </p>
              ) : null}

              <div className="mt-auto flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setBanner(null);
                    setForm({ mode: "edit", tool });
                  }}
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  Edit
                  <span className="sr-only"> {tool.name}</span>
                </button>
                <button
                  type="button"
                  disabled={tool.hasActiveApprovedLoan}
                  onClick={() => {
                    setBanner(null);
                    setToolToRemove(tool);
                  }}
                  className="flex-1 rounded-lg border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Remove
                  <span className="sr-only"> {tool.name}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ToolFormDialog
        open={form.mode !== "closed"}
        title={form.mode === "edit" ? "Edit tool listing" : "Add a tool"}
        initialValues={formInitialValues}
        onClose={() => setForm({ mode: "closed" })}
        onSubmit={handleSubmit}
      />

      <ConfirmDialog
        open={toolToRemove !== null}
        title="Remove this listing?"
        message={
          toolToRemove
            ? `"${toolToRemove.name}" will no longer be visible and any pending loan requests will be cancelled.`
            : ""
        }
        confirmLabel="Remove listing"
        onCancel={() => setToolToRemove(null)}
        onConfirm={async () => {
          try {
            await handleRemove();
          } catch (err) {
            // Re-throw so the dialog shows the error inline; also keep a clear message.
            throw new Error(getErrorMessage(err));
          }
        }}
      />
    </div>
  );
}
