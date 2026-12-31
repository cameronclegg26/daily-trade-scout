// UK entry window plus weekend and holiday gates.

import { londonClock, minutesOfDay, type LondonClock } from "../../scanner/clock.js";
import { ENTRY_END_MIN, ENTRY_START_MIN } from "./config.js";
import { holidayBlock } from "./holidays.js";

export function entryWindowBlock(now: Date, clock: LondonClock = londonClock(now)): string | null {
  if (clock.weekday === 0 || clock.weekday === 6) return "weekend";
  const holiday = holidayBlock(now);
  if (holiday) return holiday;
  const mins = minutesOfDay(clock);
  if (mins < ENTRY_START_MIN) return "before 15:15 UK";
  if (mins > ENTRY_END_MIN) return "after 20:30 UK";
  return null;
}
