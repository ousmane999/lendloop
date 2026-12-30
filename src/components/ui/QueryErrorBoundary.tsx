"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { getErrorMessage } from "@/lib/errors";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches errors thrown by Convex `useQuery` (queries throw to the nearest boundary)
 * and shows a clear message with a Retry button instead of a blank screen.
 */
export class QueryErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("QueryErrorBoundary caught an error:", error, info.componentStack);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  override render() {
    if (this.state.error) {
      return (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm">
          <h2 className="text-base font-semibold text-red-900">We could not load this page</h2>
          <p className="mt-1 text-red-800">{getErrorMessage(this.state.error)}</p>
          <button
            type="button"
            onClick={this.reset}
            className="mt-4 rounded-lg bg-red-700 px-4 py-2 font-medium text-white hover:bg-red-800"
          >
            Try again
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
