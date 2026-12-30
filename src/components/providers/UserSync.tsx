"use client";

import { useCallback, useEffect, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { getErrorMessage } from "@/lib/errors";
import { api } from "../../../convex/_generated/api";

export interface AccountSyncState {
  isAuthLoading: boolean;
  isAuthenticated: boolean;
  syncError: string | null;
  retrySync: () => void;
}

/**
 * Synchronizes the signed-in Clerk user into the Convex `users` table (`users.store`).
 * Exposes `syncError` and a `retrySync` callback so the authenticated layout never hangs
 * on an endless loading skeleton when `users.store` fails.
 */
export function useAccountSync(): AccountSyncState {
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const storeUser = useMutation(api.users.store);

  const [attempt, setAttempt] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);

  const retrySync = useCallback(() => {
    setSyncError(null);
    setAttempt((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (isAuthLoading || !isAuthenticated) {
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
          setSyncError(getErrorMessage(err, "Failed to synchronize your account profile."));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthLoading, isAuthenticated, storeUser, attempt]);

  return {
    isAuthLoading,
    isAuthenticated,
    syncError,
    retrySync,
  };
}
