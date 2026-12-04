// What the usage charts draw: the readings of the current 5-hour and 7-day windows, and nothing older. A window's readings
// are dropped as soon as Claude reports a new window, so what is kept never grows past one window's worth, however long the
// extension runs. Kept in the shared file (see shared.ts) next to the last reading, so every window draws the same chart.
// Only readings already taken are recorded: nothing here ever asks for one. Free of any `vscode` import.

import type { Snapshot } from "./state";
import { isNumber, isObject } from "./util";

/** The two limit windows, by the name `Snapshot` gives their usage. */
export type WindowKey = "fiveHour" | "sevenDay";

export const WINDOWS: readonly WindowKey[] = ["fiveHour", "sevenDay"];

/** How long each window lasts: it starts this long before the reset Claude reports for it. */
export const WINDOW_MS: Record<WindowKey, number> = { fiveHour: 5 * 60 * 60_000, sevenDay: 7 * 24 * 60 * 60_000 };

/**
 * Readings in a row at one percentage, from the first (`from`, epoch ms) to the last (`to`). `gap` says that no reading was
 * taken for a while before `from` (nobody was looking, VS Code was closed), so the chart does not pretend to know what
 * happened in between.
 */
export interface Run {
  from: number;
  to: number;
  pct: number;
  gap: boolean;
}

/** One window's readings, and when it resets (epoch ms). */
export interface Series {
  resetsAt: number;
  runs: Run[];
}

/** The current window of each limit that has one. */
export type History = Partial<Record<WindowKey, Series>>;

/**
 * At most this many runs in a window. A run starts only when the percentage changes or after a gap, so a window has fewer:
 * the 5-hour one cannot hold more than one a minute (300). The limit is for a week of the window losing focus every few
 * minutes; the oldest runs go first.
 */
export const MAX_RUNS = 400;

/**
 * The longest time between two readings that still draws as an unbroken line: two checks missed, and some slack. A window
 * checks every `intervalMs` while it is focused; a longer silence means nobody was checking.
 */
export function maxGapMs(intervalMs: number): number {
  return 2 * intervalMs + 30_000;
}

const RESETS: Record<WindowKey, "fiveHourReset" | "sevenDayReset"> = { fiveHour: "fiveHourReset", sevenDay: "sevenDayReset" };

/** The window's reset in a reading, or `undefined` when it has none still to come (no window is running). */
function resetOf(reading: Snapshot, key: WindowKey): number | undefined {
  const reset = Date.parse(reading[RESETS[key]] ?? "");
  return Number.isNaN(reset) || reset <= reading.checkedAt ? undefined : reset;
}

/**
 * `history` with `reading` in it. A reading for a window other than the one kept (its reset moved by half a window or more:
 * a few seconds of difference is the same window, reported again) starts that limit's series over, and a limit with no
 * window running has none. A reading no newer than the last one is ignored, so recording the same reading twice changes
 * nothing. `gapMs` is the longest silence that still counts as continuous (`maxGapMs`).
 */
export function addReading(history: History | undefined, reading: Snapshot, gapMs: number): History {
  const next: History = {};
  for (const key of WINDOWS) {
    const reset = resetOf(reading, key);
    if (reset === undefined) continue;
    const kept = history?.[key];
    const same = kept !== undefined && Math.abs(kept.resetsAt - reset) < WINDOW_MS[key] / 2;
    next[key] = { resetsAt: reset, runs: withReading(same ? kept.runs : [], reading.checkedAt, Math.trunc(reading[key]), gapMs) };
  }
  return next;
}

function withReading(runs: Run[], at: number, pct: number, gapMs: number): Run[] {
  const last = runs[runs.length - 1];
  if (!last) return [{ from: at, to: at, pct, gap: false }];
  if (at <= last.to) return runs; // already recorded, or older than what is
  const gap = at - last.to > gapMs;
  if (!gap && pct === last.pct) return [...runs.slice(0, -1), { ...last, to: at }];
  return [...runs, { from: at, to: at, pct, gap }].slice(-MAX_RUNS);
}

/** `history` without the windows that have reset by `now`: those readings are of no use any more. */
export function current(history: History | undefined, now: number): History {
  const next: History = {};
  for (const key of WINDOWS) {
    const series = history?.[key];
    if (series && series.resetsAt > now) next[key] = series;
  }
  return next;
}

function parseRun(x: unknown): Run | undefined {
  if (!isObject(x) || !isNumber(x.from) || !isNumber(x.to) || !isNumber(x.pct) || typeof x.gap !== "boolean") return undefined;
  return x.from <= x.to ? { from: x.from, to: x.to, pct: x.pct, gap: x.gap } : undefined;
}

function parseSeries(x: unknown): Series | undefined {
  if (!isObject(x) || !isNumber(x.resetsAt) || !Array.isArray(x.runs)) return undefined;
  const runs: Run[] = [];
  for (const r of x.runs.slice(-MAX_RUNS)) {
    const run = parseRun(r);
    if (!run || (runs.length && run.from <= runs[runs.length - 1].to)) return undefined; // out of order: not ours
    runs.push(run);
  }
  return runs.length ? { resetsAt: x.resetsAt, runs } : undefined;
}

/** A history read from the shared file: whatever is not exactly what `addReading` writes is dropped. */
export function parseHistory(x: unknown): History | undefined {
  if (!isObject(x)) return undefined;
  const history: History = {};
  for (const key of WINDOWS) {
    const series = parseSeries(x[key]);
    if (series) history[key] = series;
  }
  return history.fiveHour || history.sevenDay ? history : undefined;
}
