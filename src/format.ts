// How numbers and times are written, on the status bar, in the hover and menu, and by the command line. Free of any
// `vscode` import and of anything that touches a login, so view.ts and cli.ts (which may not import claude.ts) share it.

const BAR_WIDTH = 10;

/**
 * "▰▰▰▰▱▱▱▱▱▱": a usage percentage as ten segments, for the click menu. Segments, not the block and shade characters
 * ("█░"): the menu draws them in the interface's own font, where a shade is a grey texture and an empty bar a row of noise.
 */
export function bar(pct: number): string {
  const filled = Math.min(BAR_WIDTH, Math.max(0, Math.round((pct / 100) * BAR_WIDTH)));
  return "▰".repeat(filled) + "▱".repeat(BAR_WIDTH - filled);
}

/** "42%": a usage percentage, truncated, so 89.9 stays under a limit of 90. */
export function pct(p: number): string {
  return `${Math.trunc(p)}%`;
}

/** "14:32": the local 24-hour clock time of an epoch-ms timestamp. */
export function clockTime(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon": the local weekday of an epoch-ms timestamp. Fixed English, like the rest of the extension's text, not the system's locale. */
export function weekday(at: number): string {
  return WEEKDAYS[new Date(at).getDay()];
}

/** "Mon 03:00": the local weekday and clock time of an epoch-ms timestamp. */
export function weekdayClock(at: number): string {
  return `${weekday(at)} ${clockTime(at)}`;
}

/** The local clock time of `at` ("15:40"), with the weekday in front when that is not the day of `now` ("Mon 03:00"). */
export function dayClock(at: number, now: number): string {
  return new Date(now).toDateString() === new Date(at).toDateString() ? clockTime(at) : weekdayClock(at);
}

/** A reset Claude reported (ISO 8601) as epoch ms: NaN when it gave none, or one that cannot be read. */
export function resetMs(resetsAt: string | null | undefined): number {
  return resetsAt ? Date.parse(resetsAt) : Number.NaN;
}

/**
 * When a window resets, as the local clock time ("15:40"), with the weekday in front when it is not today ("Mon 03:00"): the
 * week's reset is days away, and the session's can be after midnight. "?" and "now" as in `timeLeft`.
 */
export function resetClock(resetsAt: string | null | undefined, now = Date.now()): string {
  const reset = resetMs(resetsAt);
  if (Number.isNaN(reset)) return "?";
  return reset <= now ? "now" : dayClock(reset, now);
}

/** "12m", "3h 12m", "6d 10h": a length of time, to the two largest units, down to the minute. */
export function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** `duration`, in seconds under a minute: "44s". */
export function span(ms: number): string {
  return ms < 60_000 ? `${Math.max(0, Math.floor(ms / 1000))}s` : duration(ms);
}

/** The time until a reset Claude reported (ISO 8601): "2h 13m", "now" once it is past, "?" when it is unknown. */
export function timeLeft(resetsAt: string | null | undefined, now = Date.now()): string {
  const reset = resetMs(resetsAt);
  if (Number.isNaN(reset)) return "?";
  return reset - now < 1000 ? "now" : duration(reset - now);
}
