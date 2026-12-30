"use client";

import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { EmptyState, LoadingState } from "@/components/ui/StatusFeedback";

/**
 * Public directory for visitors: tool name and category only
 * (the server never returns owner, condition or description to anonymous users).
 */
export function PublicToolsDirectory() {
  const tools = useQuery(api.tools.listPublic);

  if (tools === undefined) {
    return <LoadingState label="Loading available tools..." />;
  }

  if (tools.length === 0) {
    return (
      <EmptyState
        title="No tools are available right now"
        description="Check back soon, or sign in to list a tool for your neighbors."
      />
    );
  }

  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool) => (
        <li key={tool._id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h3 className="text-base font-semibold text-slate-900">{tool.name}</h3>
          <p className="mt-2 inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            {tool.category}
          </p>
        </li>
      ))}
    </ul>
  );
}
