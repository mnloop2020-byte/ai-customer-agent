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

/**
 * The instant the next calendar day starts in `timeZone` (i.e. the end of "today" there).
 * "Due today" means due before this instant, so overdue items are included.
 */
export function startOfNextDayIn(timeZone: string, now: Date = new Date()): Date {
  const today = wallClock(timeZone, now);
  const midnightAsUtc = Date.UTC(today.year, today.month - 1, today.day + 1);
  let result = midnightAsUtc - offsetMs(timeZone, new Date(midnightAsUtc));
  // Re-check once in case the offset differs at the target instant (daylight-saving change).
  const corrected = midnightAsUtc - offsetMs(timeZone, new Date(result));
  if (corrected !== result) result = corrected;
  return new Date(result);
}
