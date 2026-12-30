import { ConvexError } from "convex/values";
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Formats a Date instance (or current clock) as an ISO UTC date string (YYYY-MM-DD).
 */
export function todayUtc(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Strictly validates that a string matches YYYY-MM-DD AND represents a real calendar date in UTC
 * (e.g., rejects "2026-02-30", "2026-13-01", "25/12/2026").
 */
export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

/**
 * Validates a loan's startDate and endDate against UTC calendar rules:
 * - Both dates must be valid YYYY-MM-DD calendar dates
 * - startDate cannot be in the past (< today)
 * - endDate cannot be before startDate (< startDate)
 */
export function validateLoanDateRange(
  startDate: string,
  endDate: string,
  today: string = todayUtc(),
): void {
  if (!isValidIsoDate(startDate)) {
    throw new ConvexError("Invalid startDate: expected a valid UTC date in YYYY-MM-DD format.");
  }
  if (!isValidIsoDate(endDate)) {
    throw new ConvexError("Invalid endDate: expected a valid UTC date in YYYY-MM-DD format.");
  }
  if (!isValidIsoDate(today)) {
    throw new ConvexError("Invalid reference today date: expected YYYY-MM-DD.");
  }

  if (startDate < today) {
    throw new ConvexError("Invalid startDate: loan cannot start in the past (UTC).");
  }

  if (endDate < startDate) {
    throw new ConvexError("Invalid date range: endDate cannot be earlier than startDate.");
  }
}

/**
 * Inclusive date-range overlap check on YYYY-MM-DD strings.
 * Same-day handoff counts as an overlap (e.g. [2026-05-01, 2026-05-05] overlaps [2026-05-05, 2026-05-08]).
 */
export function doDateRangesOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
): boolean {
  return startA <= endB && startB <= endA;
}

/**
 * A loan is overdue when its status is "approved" (not yet returned) and its endDate is strictly before today UTC.
 */
export function isLoanOverdue(
  status: string,
  endDate: string,
  today: string = todayUtc(),
): boolean {
  return status === "approved" && endDate < today;
}
