// The usage charts: one line chart for each limit window, drawn as SVG in a page with no script, from the readings
// history.ts kept. Each chart runs from the window's start to its reset, with a dashed line from 0% to 100% across it: the
// steady pace that uses the whole limit exactly at the reset, and a thin strip under it for when a window was checking.
// Pure strings, free of any `vscode` import.

import { clockTime, duration, pct, resetClock } from "./format";
import { WINDOW_MS, current, maxGapMs, type History, type Series, type WindowKey } from "./history";
import type { Snapshot } from "./state";
import { WARN_PCT } from "./view";

const TITLES: Record<WindowKey, string> = { fiveHour: "Session (5h)", sevenDay: "Weekly (7d)" };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The chart's size in SVG units; the page scales it to the width of the editor. */
const W = 640;
const H = 200;
const PAD = { left: 40, right: 16, top: 10, bottom: 30 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * The shortest silence the line shows as one, as a share of the window: about 6 minutes of the session, 3 hours of the
 * week. Usage only grows within a window, so a shorter one hides little; the strip under the chart still shows it.
 */
const SHOWN_GAP_SHARE = 0.02;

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
  return key === "sevenDay" ? `${WEEKDAYS[new Date(at).getDay()]} ${clockTime(at)}` : clockTime(at);
}

/** The ticks of the time axis: every local hour for the session, every local midnight for the week. */
function ticks(start: number, end: number, key: WindowKey): { at: number; label: string }[] {
  const out: { at: number; label: string }[] = [];
  const d = new Date(start);
  if (key === "fiveHour") d.setMinutes(0, 0, 0);
  else d.setHours(0, 0, 0, 0);
  while (d.getTime() <= end) {
    if (d.getTime() >= start) out.push({ at: d.getTime(), label: key === "fiveHour" ? clockTime(d.getTime()) : WEEKDAYS[d.getDay()] });
    if (key === "fiveHour") d.setHours(d.getHours() + 1);
    else d.setDate(d.getDate() + 1);
  }
  return out;
}

/** The line of one window: what it reached, the steady pace, and when a window was checking. */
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
    parts.push(`<line class="tick" x1="${n(x(t.at))}" x2="${n(x(t.at))}" y1="${n(base + 7)}" y2="${n(base + 11)}"/>`);
    parts.push(`<text class="axis" x="${n(x(t.at))}" y="${n(H - 6)}" text-anchor="middle">${esc(t.label)}</text>`);
  }

  // The strip under the plot: a mark for each stretch read without a break, so a stretch nobody checked is a hole in it.
  parts.push(`<rect class="track" x="${n(x(start))}" y="${n(base + 3)}" width="${n(PLOT_W)}" height="3"/>`);
  const checked: [number, number][] = [];
  runs.forEach((r, i) => (i && !r.gap ? (checked[checked.length - 1][1] = r.to) : checked.push([r.from, r.to])));
  for (const [a, b] of checked) {
    const label = a === b ? `Checked at ${when(a, key)}` : `Checked ${when(a, key)}–${when(b, key)}`;
    parts.push(
      `<rect class="checked" x="${n(x(a) - 1)}" y="${n(base + 3)}" width="${n(Math.max(2, x(b) - x(a) + 2))}" height="3">` +
        `<title>${esc(label)}</title></rect>`,
    );
  }

  parts.push(`<line class="pace" x1="${n(x(start))}" y1="${n(base)}" x2="${n(x(end))}" y2="${n(y(100))}"/>`);

  // The usage: a soft area under one line through the readings, dotted only across a silence long enough to matter.
  const shownGap = Math.max(maxGapMs(60_000), WINDOW_MS[key] * SHOWN_GAP_SHARE);
  let path = "";
  let area = "";
  runs.forEach((r, i) => {
    const prev = runs[i - 1];
    const broken = prev !== undefined && r.gap && r.from - prev.to >= shownGap;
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

  if (now > start && now < end) {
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
    ? `${TITLES[key]}: ${pct(last.pct)} at ${when(last.to, key)}, steady pace there ${pct(paceAt(series, key, last.to))}`
    : `${TITLES[key]}: no readings yet`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${parts.join("")}</svg>`;
}

/** The line under a chart's title: where the window stands against the steady pace, and where it is heading. */
export function summary(key: WindowKey, series: Series): string {
  const last = series.runs[series.runs.length - 1];
  if (!last) return "No readings in this window yet.";
  const diff = Math.trunc(last.pct - paceAt(series, key, last.to));
  const against = diff === 0 ? "on the steady pace" : `${Math.abs(diff)} points ${diff > 0 ? "over" : "under"} the steady pace`;
  const p = projection(series, key);
  const heading = !p
    ? ""
    : "full" in p
      ? ` At this pace, 100% at ${when(p.full, key)}.`
      : ` At this pace, about ${pct(p.atReset)} at the reset.`;
  return `${pct(last.pct)} at ${when(last.to, key)}, ${against}.${heading}`;
}

function readingsTable(key: WindowKey, series: Series): string {
  const rows = series.runs
    .map((r) => {
      const time = r.from === r.to ? when(r.from, key) : `${when(r.from, key)}–${when(r.to, key)}`;
      return `<tr><td>${esc(time)}</td><td>${pct(r.pct)}</td><td>${r.gap ? "after a gap" : ""}</td></tr>`;
    })
    .join("");
  return `<details><summary>Readings</summary><table><thead><tr><th>Time</th><th>Used</th><th></th></tr></thead><tbody>${rows}</tbody></table></details>`;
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
  padding: 0 20px 20px; max-width: 900px; }
h1 { font-size: 1.3em; font-weight: 600; margin: 16px 0 4px; }
h2 { font-size: 1.1em; font-weight: 600; margin: 24px 0 2px; }
.sub, .note, .axis, td:last-child { color: var(--vscode-descriptionForeground); }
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
.track { fill: var(--vscode-descriptionForeground); fill-opacity: 0.15; }
.checked { fill: var(--usage); fill-opacity: 0.6; }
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

const LEGEND =
  `<div class="legend">` +
  `<span><svg viewBox="0 0 24 10"><line class="usage" x1="2" y1="5" x2="22" y2="5"/></svg>Used</span>` +
  `<span><svg viewBox="0 0 24 10"><line class="pace" x1="0" y1="5" x2="24" y2="5"/></svg>Steady pace to 100% at the reset</span>` +
  `<span><svg viewBox="0 0 24 10"><line class="across" x1="2" y1="5" x2="22" y2="5"/></svg>No readings for a while</span>` +
  `<span><svg viewBox="0 0 24 10"><rect class="track" x="0" y="3.5" width="24" height="3"/>` +
  `<rect class="checked" x="0" y="3.5" width="9" height="3"/><rect class="checked" x="15" y="3.5" width="9" height="3"/></svg>` +
  `When a window was checking</span>` +
  `</div>`;

function section(key: WindowKey, series: Series | undefined, reset: number | undefined, now: number): string {
  const title = `<h2>${TITLES[key]}</h2>`;
  const resetsAt = series?.resetsAt ?? reset;
  if (resetsAt === undefined || resetsAt <= now) return `${title}<p class="empty">No window running: it starts with the next use of Claude.</p>`;
  const resets = `Resets ${esc(resetClock(new Date(resetsAt).toISOString(), now))}, in ${duration(resetsAt - now)}.`;
  const shown = series ?? { resetsAt, runs: [] };
  return (
    `${title}<p class="sub">${esc(summary(key, shown))} ${resets}</p>` +
    chartSvg(key, shown, now) +
    (series ? readingsTable(key, series) : "")
  );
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
    const resetOf = (iso: string | null | undefined) => {
      const t = Date.parse(iso ?? "");
      return Number.isNaN(t) ? undefined : t;
    };
    body =
      LEGEND +
      section("fiveHour", history.fiveHour, resetOf(input.snapshot?.fiveHourReset), now) +
      section("sevenDay", history.sevenDay, resetOf(input.snapshot?.sevenDayReset), now) +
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
