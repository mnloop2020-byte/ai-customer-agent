/** Calendar date and wall-clock time of `instant` in `timeZone`. */
function wallClock(timeZone: string, instant: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

/** How far `timeZone` is ahead of UTC at `instant`, in ms. */
function offsetMs(timeZone: string, instant: Date): number {
  const w = wallClock(timeZone, instant);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Reads a `datetime-local` value ("2026-11-29T17:00") as wall-clock time in `timeZone` and returns that instant.
 * Staff type the workspace's local time, whatever zone their browser is in. Invalid or offset-carrying → null.
 */
export function instantFromWallClock(timeZone: string, value: string): Date | null {
  const m = WALL_CLOCK.exec(value);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map((part) => Number(part ?? 0));
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(asUtc);
  // Date.UTC rolls over (Feb 30 → Mar 2, 24:00 → next day); reject instead of guessing.
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1 || check.getUTCHours() !== hour) return null;
  let result = asUtc - offsetMs(timeZone, check);
  // Re-check once in case the offset differs at the target instant (daylight-saving change).
  const corrected = asUtc - offsetMs(timeZone, new Date(result));
  if (corrected !== result) result = corrected;
  return new Date(result);
}

/**
 * The instant the next calendar day starts in `timeZone` (i.e. the end of "today" there).
 * "Due today" means due before this instant, so overdue items are included.
 */
export function startOfNextDayIn(timeZone: string, now: Date = new Date()): Date {
  const today = wallClock(timeZone, now);
  return localMidnight(timeZone, today.year, today.month - 1, today.day + 1);
}

/** The instant "today" started in `timeZone` (local midnight). */
export function startOfDayIn(timeZone: string, now: Date = new Date()): Date {
  const today = wallClock(timeZone, now);
  return localMidnight(timeZone, today.year, today.month - 1, today.day);
}

/** The instant the current month started in `timeZone` (local midnight of the 1st). */
export function startOfMonthIn(timeZone: string, now: Date = new Date()): Date {
  const today = wallClock(timeZone, now);
  return localMidnight(timeZone, today.year, today.month - 1, 1);
}

/** Local midnight of a calendar day in `timeZone` (month 0-based; Date.UTC rolls day/month over). */
function localMidnight(timeZone: string, year: number, monthIndex: number, day: number): Date {
  const midnightAsUtc = Date.UTC(year, monthIndex, day);
  let result = midnightAsUtc - offsetMs(timeZone, new Date(midnightAsUtc));
  // Re-check once in case the offset differs at the target instant (daylight-saving change).
  const corrected = midnightAsUtc - offsetMs(timeZone, new Date(result));
  if (corrected !== result) result = corrected;
  return new Date(result);
}
