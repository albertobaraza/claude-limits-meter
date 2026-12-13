// The usage charts: one line chart for each limit window, drawn as SVG in a page with no script, from the readings
// history.ts kept. Each chart runs from the window's start to its reset, with a dashed line from 0% to 100% across it: the
// steady pace that uses the whole limit exactly at the reset. Pure strings, free of any `vscode` import.

import { clockTime, dayClock, duration, pct, resetMs, weekday, weekdayClock } from "./format";
import { WINDOW_MS, current, type History, type Run, type Series, type WindowKey } from "./history";
import type { Snapshot, State } from "./state";
import { WARN_PCT, WINDOW_TITLE } from "./view";

/** The chart's size in SVG units; the page scales it to the width of the editor. */
const W = 640;
const H = 200;
const PAD = { left: 40, right: 16, top: 10, bottom: 24 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * The shortest silence the line shows as one, as a share of the window: about 6 minutes of the session, 3 hours of the
 * week. Usage only grows within a window, so a shorter one hides little: the readings on either side bound it.
 */
const SHOWN_GAP_SHARE = 0.02;

const shownGapMs = (key: WindowKey) => WINDOW_MS[key] * SHOWN_GAP_SHARE;

/** Whether the line is broken between `prev` and `run`, the run after it: nobody checked for long enough to show. */
const brokenBetween = (key: WindowKey, prev: Run, run: Run) => run.gap && run.from - prev.to >= shownGapMs(key);

/** A number for an SVG attribute: a tenth of a unit is finer than a pixel. */
const n = (x: number) => String(Math.round(x * 10) / 10);

/** Where the window's usage would be at `at` on the steady pace: 0% at its start, 100% at its reset. */
export function paceAt(series: Pick<Series, "resetsAt">, key: WindowKey, at: number): number {
  const start = series.resetsAt - WINDOW_MS[key];
  return (100 * (at - start)) / WINDOW_MS[key];
}

/**
 * Where the window is heading at its average pace so far (the last reading over the time since the window started): the
 * time it reaches 100%, or the usage it ends at if it does not get there before the reset.
 */
export function projection(series: Series, key: WindowKey): { full: number } | { atReset: number } | undefined {
  const last = series.runs[series.runs.length - 1];
  const start = series.resetsAt - WINDOW_MS[key];
  if (!last || last.to <= start) return undefined;
  if (last.pct <= 0) return { atReset: 0 };
  const full = start + ((last.to - start) * 100) / last.pct;
  return full < series.resetsAt ? { full } : { atReset: (last.pct * WINDOW_MS[key]) / (last.to - start) };
}

/** A time on the chart's axis and in its tooltips: the clock, with the weekday in front for the week. */
function when(at: number, key: WindowKey): string {
  return key === "sevenDay" ? weekdayClock(at) : clockTime(at);
}

/**
 * How far an end of the axis is from the nearest mark before it gets one of its own, as a share of the window: half an hour
 * of the session, 17 hours of the week. Closer than that, the two labels would run into each other.
 */
const EDGE_MARK_SHARE = 0.1;

/**
 * The ticks of the time axis: every local hour for the session, every local midnight for the week. A window seldom starts
 * and ends on one, so an end that is far from the nearest of them is marked too, with its time: a session that resets at
 * 23:50 would otherwise end 50 minutes after the last time the axis names.
 */
function ticks(start: number, end: number, key: WindowKey): { at: number; label: string }[] {
  const out: { at: number; label: string }[] = [];
  const d = new Date(start);
  if (key === "fiveHour") d.setMinutes(0, 0, 0);
  else d.setHours(0, 0, 0, 0);
  while (d.getTime() <= end) {
    if (d.getTime() >= start) out.push({ at: d.getTime(), label: key === "fiveHour" ? clockTime(d.getTime()) : weekday(d.getTime()) });
    if (key === "fiveHour") d.setHours(d.getHours() + 1);
    else d.setDate(d.getDate() + 1);
  }
  const edge = WINDOW_MS[key] * EDGE_MARK_SHARE;
  if ((out[0]?.at ?? end) - start >= edge) out.unshift({ at: start, label: when(start, key) });
  if (end - (out[out.length - 1]?.at ?? start) >= edge) out.push({ at: end, label: when(end, key) });
  return out;
}

/** The line of one window: what it reached, against the steady pace, dotted across a long stretch nobody checked. */
export function chartSvg(key: WindowKey, series: Series, now: number): string {
  const end = series.resetsAt;
  const start = end - WINDOW_MS[key];
  const runs = series.runs.filter((r) => r.to >= start);
  const top = Math.max(100, ...runs.map((r) => r.pct));
  const x = (t: number) => PAD.left + (Math.min(Math.max(t, start), end) - start) * (PLOT_W / WINDOW_MS[key]);
  const y = (p: number) => PAD.top + (1 - Math.max(0, p) / top) * PLOT_H;
  const base = y(0);
  const parts: string[] = [];

  parts.push(`<rect class="warn" x="${n(x(start))}" y="${n(y(top))}" width="${n(PLOT_W)}" height="${n(y(WARN_PCT) - y(top))}"/>`);
  for (const p of [0, 25, 50, 75, 100]) {
    parts.push(`<line class="grid" x1="${n(x(start))}" x2="${n(x(end))}" y1="${n(y(p))}" y2="${n(y(p))}"/>`);
    parts.push(`<text class="axis" x="${n(PAD.left - 6)}" y="${n(y(p) + 4)}" text-anchor="end">${p}%</text>`);
  }
  for (const t of ticks(start, end, key)) {
    parts.push(`<line class="tick" x1="${n(x(t.at))}" x2="${n(x(t.at))}" y1="${n(base)}" y2="${n(base + 4)}"/>`);
    parts.push(`<text class="axis" x="${n(x(t.at))}" y="${n(H - 6)}" text-anchor="middle">${esc(t.label)}</text>`);
  }

  parts.push(`<line class="pace" x1="${n(x(start))}" y1="${n(base)}" x2="${n(x(end))}" y2="${n(y(100))}"/>`);

  // The usage: a soft area under one line through the readings, dotted only across a silence long enough to matter.
  let path = "";
  let area = "";
  runs.forEach((r, i) => {
    const prev = runs[i - 1];
    const broken = prev !== undefined && brokenBetween(key, prev, r);
    if (broken) {
      parts.push(`<line class="across" x1="${n(x(prev.to))}" y1="${n(y(prev.pct))}" x2="${n(x(r.from))}" y2="${n(y(r.pct))}"/>`);
    }
    const seg = `${n(x(r.from))} ${n(y(r.pct))}L${n(x(r.to))} ${n(y(r.pct))}`;
    path += `${prev && !broken ? "L" : "M"}${seg}`;
    area += `${prev ? "L" : "M"}${seg}`;
  });
  const first = runs[0];
  const last = runs[runs.length - 1];
  if (first && last) {
    parts.push(`<path class="area" d="${area}L${n(x(last.to))} ${n(base)}L${n(x(first.from))} ${n(base)}Z"/>`);
    parts.push(`<path class="usage" d="${path}"/>`);
  }

  // Now, only when it is well past the last reading: otherwise the dot at the end of the line already says where it is.
  if (now > start && now < end && (!last || now - last.to >= shownGapMs(key))) {
    parts.push(`<line class="now" x1="${n(x(now))}" x2="${n(x(now))}" y1="${n(y(top))}" y2="${n(base)}"><title>Now</title></line>`);
  }
  if (last) parts.push(`<circle class="dot" cx="${n(x(last.to))}" cy="${n(y(last.pct))}" r="4"/>`);

  // Hover: each run's span, wider than the line, says what was read then (a title needs no script).
  for (const r of runs) {
    const a = x(r.from) - 3;
    const label = r.from === r.to ? `${pct(r.pct)} at ${when(r.from, key)}` : `${pct(r.pct)}, ${when(r.from, key)}–${when(r.to, key)}`;
    parts.push(
      `<rect class="hit" x="${n(a)}" y="${n(y(top))}" width="${n(Math.max(6, x(r.to) + 3 - a))}" height="${n(PLOT_H)}">` +
        `<title>${esc(label)}</title></rect>`,
    );
  }

  const aria = last
    ? `${WINDOW_TITLE[key]}: ${pct(last.pct)} at ${when(last.to, key)}, steady pace there ${pct(paceAt(series, key, last.to))}`
    : `${WINDOW_TITLE[key]}: no readings yet`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${parts.join("")}</svg>`;
}

/** The line under a chart's title: where the window stands against the steady pace, and where it is heading. */
export function summary(key: WindowKey, series: Series): string {
  const last = series.runs[series.runs.length - 1];
  if (!last) return "No readings in this window yet.";
  const diff = Math.trunc(last.pct - paceAt(series, key, last.to));
  const against = diff === 0 ? "on the steady pace" : `${Math.abs(diff)} ${Math.abs(diff) === 1 ? "point" : "points"} ${diff > 0 ? "over" : "under"} the steady pace`;
  const p = projection(series, key);
  const heading = !p
    ? ""
    : "full" in p
      ? ` At this pace, 100% at ${when(p.full, key)}.`
      : ` At this pace, about ${pct(p.atReset)} at the reset.`;
  return `${pct(last.pct)} at ${when(last.to, key)}, ${against}.${heading}`;
}

/**
 * The readings as a table: a row each time the usage changed, at the first reading that showed it. A stretch nobody checked
 * has no row: the chart draws it, and here it is the time between two rows.
 */
function readingsTable(key: WindowKey, series: Series): string {
  const rows: string[] = [];
  series.runs.forEach((r, i) => {
    if (r.pct !== series.runs[i - 1]?.pct) rows.push(`<tr><td>${esc(when(r.from, key))}</td><td>${pct(r.pct)}</td></tr>`);
  });
  return `<details><summary>Readings</summary><table><thead><tr><th>Time</th><th>Used</th></tr></thead><tbody>${rows.join("")}</tbody></table></details>`;
}

/** Whether the chart of `series` draws a dotted line somewhere: a stretch nobody checked, long enough to show. */
function hasShownGap(key: WindowKey, series: Series | undefined): boolean {
  const start = (series?.resetsAt ?? 0) - WINDOW_MS[key];
  const runs = series?.runs.filter((r) => r.to >= start) ?? [];
  return runs.some((r, i) => i > 0 && brokenBetween(key, runs[i - 1], r));
}

export interface ChartPageInput {
  /** A random value for the Content-Security-Policy: the page's one style block carries it, and nothing else may run. */
  nonce: string;
  /** The readings kept for the login on screen; `undefined` when there is none to look them up by. */
  history?: History;
  /** The last reading, for a window that has no readings kept yet (it started before this version, or the file was lost). */
  snapshot?: Snapshot;
  /** Why there is nothing to draw (no login, an expired one), instead of the charts. */
  message?: string;
  now: number;
}

// Claude's own orange for the usage: it reads on light and dark themes alike (3:1 against white and against black).
const CSS = `
:root { --usage: #d97757; }
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground);
  padding: 0 20px 20px; max-width: 900px; margin: 0 auto; }
h1 { font-size: 1.3em; font-weight: 600; margin: 16px 0 4px; }
h2 { font-size: 1.1em; font-weight: 600; margin: 24px 0 2px; }
.sub, .note, .axis { color: var(--vscode-descriptionForeground); }
.sub { margin: 0 0 8px; }
.note { margin: 24px 0 0; font-size: 0.9em; }
svg { width: 100%; height: auto; display: block; overflow: visible; }
.axis { font-size: 11px; fill: var(--vscode-descriptionForeground); }
.grid { stroke: var(--vscode-editorWidget-border, var(--vscode-widget-border, #8884)); stroke-opacity: 0.6; stroke-width: 1; }
.tick { stroke: var(--vscode-descriptionForeground); stroke-width: 1; }
.warn { fill: var(--vscode-charts-red); fill-opacity: 0.05; }
.pace { stroke: var(--vscode-descriptionForeground); stroke-opacity: 0.7; stroke-width: 1.25; stroke-dasharray: 5 4; fill: none; }
.area { fill: var(--usage); fill-opacity: 0.14; }
.usage { stroke: var(--usage); stroke-width: 2.25; fill: none; stroke-linejoin: round; stroke-linecap: round; }
.across { stroke: var(--usage); stroke-width: 2; stroke-dasharray: 1 4; stroke-linecap: round; }
.now { stroke: var(--vscode-foreground); stroke-opacity: 0.4; stroke-width: 1; }
.dot { fill: var(--usage); stroke: var(--vscode-editor-background); stroke-width: 2; }
.hit { fill: transparent; }
.legend { display: flex; gap: 16px; flex-wrap: wrap; margin: 6px 0 0; font-size: 0.9em; color: var(--vscode-descriptionForeground); }
.legend svg { display: inline-block; width: 24px; height: 10px; vertical-align: middle; margin-right: 4px; }
.empty { border: 1px dashed var(--vscode-editorWidget-border, #8886); padding: 16px; color: var(--vscode-descriptionForeground); }
details { margin-top: 6px; }
summary { cursor: pointer; user-select: none; width: fit-content; color: var(--vscode-textLink-foreground); }
summary:hover { color: var(--vscode-textLink-activeForeground); }
table { border-collapse: collapse; margin-top: 4px; }
td, th { padding: 2px 12px 2px 0; text-align: left; font-variant-numeric: tabular-nums; }
`;

/** What the lines are. The dotted one is named only on a page that draws one. */
const legend = (dotted: boolean) =>
  `<div class="legend">` +
  `<span><svg viewBox="0 0 24 10"><line class="usage" x1="2" y1="5" x2="22" y2="5"/></svg>Used</span>` +
  `<span><svg viewBox="0 0 24 10"><line class="pace" x1="0" y1="5" x2="24" y2="5"/></svg>Steady pace to 100% at the reset</span>` +
  (dotted ? `<span><svg viewBox="0 0 24 10"><line class="across" x1="2" y1="5" x2="22" y2="5"/></svg>No readings for a while</span>` : "") +
  `</div>`;

/** One window's part of the page. `reset` is the last reading's (NaN when it gave none), for a window with no readings kept. */
function section(key: WindowKey, series: Series | undefined, reset: number, now: number): string {
  const title = `<h2>${WINDOW_TITLE[key]}</h2>`;
  const resetsAt = series?.resetsAt ?? reset;
  if (!(resetsAt > now)) return `${title}<p class="empty">No window running: it starts with the next use of Claude.</p>`;
  const resets = `Resets ${esc(dayClock(resetsAt, now))}, in ${duration(resetsAt - now)}.`;
  const shown = series ?? { resetsAt, runs: [] };
  return (
    `${title}<p class="sub">${esc(summary(key, shown))} ${resets}</p>` +
    chartSvg(key, shown, now) +
    (series ? readingsTable(key, series) : "")
  );
}

/**
 * Why a state has no charts to draw, in the page's words, or `undefined` when it has: a login the readings are kept for
 * (`State.login`), which is how they are looked up in the shared file.
 */
export function chartMessage(state: State): string | undefined {
  switch (state.status) {
    case "loading":
      return "Reading the usage…";
    case "noCreds":
      return "No Claude Code login found. Sign in to Claude Code and the charts start with the next check.";
    case "expired":
      return "The Claude Code login has expired: the charts come back with the next reading.";
    default:
      return state.login ? undefined : "No reading yet for this login: the charts start with the next check.";
  }
}

/** The whole page: both charts, or `message` when there is nothing to draw. No script; one style block, by nonce. */
export function chartPage(input: ChartPageInput): string {
  const { nonce, now } = input;
  const history = current(input.history, now);
  const csp = `default-src 'none'; style-src 'nonce-${nonce}';`;
  let body: string;
  if (input.message) {
    body = `<p class="empty">${esc(input.message)}</p>`;
  } else {
    body =
      legend(hasShownGap("fiveHour", history.fiveHour) || hasShownGap("sevenDay", history.sevenDay)) +
      section("fiveHour", history.fiveHour, resetMs(input.snapshot?.fiveHourReset), now) +
      section("sevenDay", history.sevenDay, resetMs(input.snapshot?.sevenDayReset), now) +
      `<p class="note">Drawn from the checks the status bar already makes, while a VS Code window is focused: this page never ` +
      `asks for a reading. A window's line is cleared when it resets.` +
      (input.snapshot ? ` Last checked ${clockTime(input.snapshot.checkedAt)}.` : "") +
      `</p>`;
  }
  return (
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>Claude Usage Charts</title><style nonce="${esc(nonce)}">${CSS}</style></head>` +
    `<body><h1>Claude usage</h1>${body}</body></html>`
  );
}
