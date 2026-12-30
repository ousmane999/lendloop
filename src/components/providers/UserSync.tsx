"use client";

import { useEffect, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";

export function UserSync() {
  const { isAuthenticated } = useConvexAuth();
  const storeUser = useMutation(api.users.store);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }

    let cancelled = false;

    void storeUser()
      .then(() => {
        if (!cancelled) {
          setSyncError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : "Failed to sync user profile.";
          setSyncError(message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, storeUser]);

  if (!syncError) {
    return null;
  }

  return (
    <div
      role="alert"
      className="border-b border-red-200 bg-red-50 px-4 py-2 text-center text-sm text-red-700"
    >
      Account sync error: {syncError}
    </div>
  );
}
