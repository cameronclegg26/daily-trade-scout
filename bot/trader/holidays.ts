// US cash-session holidays and early closes. Times are America/New_York.

import { nyClock } from "../../scanner/quantLevels.js";

const HOLIDAYS = new Set([
  "2026-01-01",
  "2026-01-19",
  "2026-02-16",
  "2026-04-03",
  "2026-05-25",
  "2026-06-19",
  "2026-07-03",
  "2026-09-07",
  "2026-11-26",
  "2026-12-25",
  "2027-01-01",
  "2027-01-18",
  "2027-02-15",
  "2027-03-26",
  "2027-05-31",
  "2027-06-18",
  "2027-07-05",
  "2027-09-06",
  "2027-11-25",
  "2027-12-24",
]);

const EARLY_CLOSE = new Set([
  "2026-11-27",
  "2026-12-24",
  "2027-11-26",
]);

export function holidayBlock(now: Date): string | null {
  const ny = nyClock(now.getTime());
  if (HOLIDAYS.has(ny.date)) return `US market holiday ${ny.date}`;
  if (EARLY_CLOSE.has(ny.date) && ny.minutes >= 13 * 60) return `US early-close afternoon ${ny.date}`;
  return null;
}

export function isUsHoliday(date: string): boolean {
  return HOLIDAYS.has(date);
}

export function isEarlyClose(date: string): boolean {
  return EARLY_CLOSE.has(date);
}
