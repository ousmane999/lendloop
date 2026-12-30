import { ConvexError } from "convex/values";

/**
 * Extracts a clean user-facing message from a `ConvexError` (preserved in production builds)
 * or falls back to a safe message for unexpected runtime errors.
 */
export function getErrorMessage(
  error: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  if (error instanceof ConvexError) {
    if (typeof error.data === "string" && error.data.trim().length > 0) {
      return error.data.trim();
    }
    if (
      typeof error.data === "object" &&
      error.data !== null &&
      "message" in error.data &&
      typeof (error.data as { message?: unknown }).message === "string"
    ) {
      const msg = (error.data as { message: string }).message.trim();
      if (msg.length > 0) {
        return msg;
      }
    }
  }

  // Handle serialized ConvexError-like objects across realms/test runners (`data` field)
  if (
    typeof error === "object" &&
    error !== null &&
    "data" in error &&
    typeof (error as { data?: unknown }).data === "string"
  ) {
    const dataMsg = (error as { data: string }).data.trim();
    if (dataMsg.length > 0) {
      return dataMsg;
    }
  }

  if (!(error instanceof Error) || !error.message) {
    return fallback;
  }

  const match = /Uncaught (?:Convex)?Error:\s*(.+?)(?:\s+at\s|\n|$)/.exec(error.message);
  if (match?.[1]) {
    return match[1].trim();
  }

  if (error.message.includes("Server Error")) {
    return fallback;
  }

  return error.message;
}
