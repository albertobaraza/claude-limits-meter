// The usage charts: one line chart for each limit window, drawn as SVG in a page with no script, from the readings
// history.ts kept. Each chart runs from the window's start to its reset, with a dashed line from 0% to 100% across it: the
// steady pace that uses the whole limit exactly at the reset. Under them, what the last reading said about the week beyond
// its total (breakdown.ts): the limits models have of their own, and the week's usage by model and by product. Pure strings,
// free of any `vscode` import.

import type { Breakdown, ModelLimit } from "./breakdown";
import { clockTime, dayClock, duration, pct, resetMs, weekday, weekdayClock } from "./format";
import { WINDOW_MS, current, type History, type Run, type Series, type WindowKey } from "./history";
import type { Snapshot, State } from "./state";
import { WARN_PCT, WINDOW_TITLE } from "./view";

/**
 * The chart's size in SVG units; the page scales it to the width it is given, text included. So a page draws each chart
 * twice, `WIDE` for an editor or the panel and `NARROW` for a side bar, and its style block shows the one that fits: one
 * drawing scaled down to a side bar's width would have axis labels a few pixels high.
 */
export const WIDE = 640;
export const NARROW = 320;
/** At this width and below, in CSS pixels, the page shows the narrow charts. */
const NARROW_MAX_PX = 480;
const H = 200;
const PAD = { left: 40, right: 16, top: 10, bottom: 24 };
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
 * of the session, 17 hours of the week. Closer than that, the two labels would run into each other. On a narrow chart the
 * share is larger, so that the two are still `EDGE_MARK_UNITS` apart.
 */
const EDGE_MARK_SHARE = 0.1;
const EDGE_MARK_UNITS = 50;

/**
 * The ticks of the time axis: every local hour for the session, every local midnight for the week. A window seldom starts
 * and ends on one, so an end that is far from the nearest of them is marked too, with its time: a session that resets at
 * 23:50 would otherwise end 50 minutes after the last time the axis names.
 */
function ticks(start: number, end: number, key: WindowKey, plotW: number): { at: number; label: string }[] {
  const out: { at: number; label: string }[] = [];
  const d = new Date(start);
  if (key === "fiveHour") d.setMinutes(0, 0, 0);
  else d.setHours(0, 0, 0, 0);
  while (d.getTime() <= end) {
    if (d.getTime() >= start) out.push({ at: d.getTime(), label: key === "fiveHour" ? clockTime(d.getTime()) : weekday(d.getTime()) });
    if (key === "fiveHour") d.setHours(d.getHours() + 1);
    else d.setDate(d.getDate() + 1);
  }
  const edge = WINDOW_MS[key] * Math.max(EDGE_MARK_SHARE, EDGE_MARK_UNITS / plotW);
  if ((out[0]?.at ?? end) - start >= edge) out.unshift({ at: start, label: when(start, key) });
  if (end - (out[out.length - 1]?.at ?? start) >= edge) out.push({ at: end, label: when(end, key) });
  return out;
}

/**
 * The line of one window: what it reached, against the steady pace, dotted across a long stretch nobody checked. `width` is
 * in SVG units (`WIDE` or `NARROW`); `cls` is a class for the page's style block to show or hide it by.
 */
export function chartSvg(key: WindowKey, series: Series, now: number, width = WIDE, cls?: string): string {
  const PLOT_W = width - PAD.left - PAD.right;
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
  for (const t of ticks(start, end, key, PLOT_W)) {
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
  const attr = cls ? ` class="${cls}"` : "";
  return `<svg${attr} viewBox="0 0 ${width} ${H}" role="img" aria-label="${esc(aria)}">${parts.join("")}</svg>`;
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

// ── the week in detail ──

/** The widths of the thin bars, in SVG units: the page stretches them to the width they are given. */
const BAR_W = 300;
const BAR_H = 8;
const SEG_GAP = 2;
/** The narrowest a part that used something is drawn, so it can be seen and hovered. */
const SEG_MIN = 2;
/** The parts with a colour of their own; past these the rest is drawn, and listed, as one. */
const MAX_COLOURS = 5;

/** One part of the week's usage: its share of what was used, and the same in points of the weekly limit. */
interface Part {
  name: string;
  share: number;
  ofWeek: number;
  /** Whatever has no name of its own: drawn grey, after the named parts. */
  rest?: boolean;
}

/** `parts` as at most `MAX_COLOURS` named ones in their order, and one for everything else. */
function folded(parts: Part[], restName: string): Part[] {
  const named = parts.filter((p) => !p.rest).slice(0, MAX_COLOURS);
  const others = parts.filter((p) => !named.includes(p));
  if (!others.length) return named;
  const sum = (f: (p: Part) => number) => others.reduce((a, p) => a + f(p), 0);
  const name = others.length === 1 ? others[0].name : restName;
  return [...named, { name, share: sum((p) => p.share), ofWeek: sum((p) => p.ofWeek), rest: true }];
}

/**
 * The week's usage by model, from the limits that say how much of the weekly limit they account for, or `undefined` when
 * none does or the numbers do not fit (more than the week's total): then there is nothing to split.
 */
function modelParts(models: ModelLimit[], week: number): Part[] | undefined {
  const named = models.flatMap((m) => (m.ofWeek === undefined ? [] : [{ name: m.name, ofWeek: m.ofWeek }]));
  const used = named.reduce((a, m) => a + m.ofWeek, 0);
  if (!named.length || !(week > 0) || used > Math.trunc(week) + 1) return undefined;
  const parts: Part[] = named.map((m) => ({ ...m, share: Math.min(100, Math.round((100 * m.ofWeek) / week)) }));
  const share = Math.max(0, 100 - parts.reduce((a, p) => a + p.share, 0));
  return [...parts, { name: "Other models", share, ofWeek: Math.max(0, Math.trunc(week) - used), rest: true }];
}

/** A split of the week's usage: a thin bar in parts and, under it, each part's name and numbers. A part at zero has neither. */
function split(title: string, all: Part[], restName: string): string {
  const parts = folded(all, restName);
  const shown = parts.map((p, i) => ({ ...p, cls: p.rest ? "rest" : `s${i + 1}` })).filter((p) => p.share > 0 || p.ofWeek > 0);
  const total = shown.reduce((a, p) => a + p.share, 0);
  if (!shown.length || !(total > 0)) return "";
  const room = BAR_W - SEG_GAP * (shown.length - 1) - SEG_MIN * shown.length;
  let at = 0;
  const rects = shown.map((p) => {
    const w = SEG_MIN + (room * p.share) / total;
    const label = `${p.name}: ${pct(p.share)} of the usage, ${pct(p.ofWeek)} of the weekly limit`;
    const rect = `<rect class="${p.cls}" x="${n(at)}" width="${n(w)}" height="${BAR_H}" rx="2"><title>${esc(label)}</title></rect>`;
    at += w + SEG_GAP;
    return rect;
  });
  const aria = `${title}: ${shown.map((p) => `${p.name} ${pct(p.share)}`).join(", ")}`;
  const rows = shown.map(
    (p) =>
      `<tr><td><svg class="sw" viewBox="0 0 10 10" aria-hidden="true"><rect class="${p.cls}" width="10" height="10" rx="2"/></svg>` +
      `${esc(p.name)}</td><td>${pct(p.share)}</td><td>${pct(p.ofWeek)}</td></tr>`,
  );
  return (
    `<section><h3>${esc(title)}</h3>` +
    `<svg class="bar" viewBox="0 0 ${BAR_W} ${BAR_H}" preserveAspectRatio="none" role="img" aria-label="${esc(aria)}">${rects.join("")}</svg>` +
    `<table class="parts"><thead><tr><th></th><th>Share</th><th>Of weekly limit</th></tr></thead>` +
    `<tbody>${rows.join("")}</tbody></table></section>`
  );
}

/** The limits models have of their own: a meter each, against its own allowance, and when it resets. */
function modelMeters(models: ModelLimit[], now: number): string {
  if (!models.length) return "";
  const meters = models.map((m) => {
    const fill = (BAR_W * Math.min(100, Math.max(0, m.pct))) / 100;
    const reset = resetMs(m.resetsAt);
    return (
      `<div class="limit"><p class="head"><span>${esc(m.name)}</span><span>${pct(m.pct)}</span></p>` +
      `<svg class="bar" viewBox="0 0 ${BAR_W} ${BAR_H}" preserveAspectRatio="none" role="img" aria-label="${esc(`${m.name}: ${pct(m.pct)} of its own limit`)}">` +
      `<rect class="track" width="${BAR_W}" height="${BAR_H}" rx="2"/>` +
      (fill > 0 ? `<rect class="${m.pct >= WARN_PCT ? "full" : "s1"}" width="${n(Math.max(SEG_MIN, fill))}" height="${BAR_H}" rx="2"/>` : "") +
      `</svg>` +
      (reset > now ? `<p class="sub">Resets ${esc(dayClock(reset, now))}, in ${duration(reset - now)}.</p>` : "") +
      `</div>`
    );
  });
  return `<section><h3>Model limits</h3>${meters.join("")}</section>`;
}

/**
 * What the last reading said about the week beyond its total, or nothing when it said nothing, or the week it was about is
 * over. Claude gives these as they stand, so there is no line to draw: only the last reading's numbers.
 */
function weekDetail(snapshot: Snapshot | undefined, now: number): string {
  const breakdown: Breakdown | undefined = snapshot?.breakdown;
  if (!snapshot || !breakdown || !(resetMs(snapshot.sevenDayReset) > now)) return "";
  const models = breakdown.models ?? [];
  const byModel = modelParts(models, snapshot.sevenDay);
  const blocks = [
    modelMeters(models, now),
    byModel ? split("Usage by model", byModel, "Other models") : "",
    split("Usage by product", (breakdown.products ?? []).map((p) => ({ ...p, rest: p.name.toLowerCase() === "other" })), "Other"),
  ].filter((b) => b);
  if (!blocks.length) return "";
  return (
    `<h2>This week in detail</h2>` +
    `<p class="sub">${pct(snapshot.sevenDay)} of the weekly limit used, as Claude reported it at ${esc(dayClock(snapshot.checkedAt, now))}.</p>` +
    `<div class="detail">${blocks.join("")}</div>`
  );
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
  /** Leaves out the page's own title: in a view of the panel or a side bar, the view's title already says it. */
  untitled?: boolean;
}

// Claude's own orange for the usage: it reads on light and dark themes alike (3:1 against white and against black). The
// parts of a split take it first, then four more hues, stepped for the light and for the dark themes (VS Code says which on
// the body), in an order that keeps neighbours apart for colour-blind readers too; the table under each bar names them.
const CSS = `
:root { --usage: #d97757; --s2: #257de0; --s3: #00b894; --s4: #f2a600; --s5: #ee7fac; }
body.vscode-dark, body.vscode-high-contrast:not(.vscode-high-contrast-light) { --s2: #338ced; --s3: #00a888; --s4: #d28e05; --s5: #e24d8b; }
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground);
  padding: 0 20px 20px; max-width: 900px; margin: 0 auto; }
h1 { font-size: 1.3em; font-weight: 600; margin: 16px 0 4px; }
h2 { font-size: 1.1em; font-weight: 600; margin: 24px 0 2px; }
h3 { font-size: 1em; font-weight: 600; margin: 12px 0 6px; }
.sub, .note, .axis, .parts th { color: var(--vscode-descriptionForeground); }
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
.detail { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 4px 40px; align-items: start; }
.detail section { min-width: 0; }
svg.bar { height: 8px; overflow: hidden; }
svg.sw { display: inline-block; width: 10px; height: 10px; margin-right: 6px; }
.s1 { fill: var(--usage); } .s2 { fill: var(--s2); } .s3 { fill: var(--s3); } .s4 { fill: var(--s4); } .s5 { fill: var(--s5); }
.rest { fill: var(--vscode-descriptionForeground); fill-opacity: 0.5; }
.track { fill: var(--usage); fill-opacity: 0.18; }
.full { fill: var(--vscode-charts-red, #e5484d); }
.parts { width: 100%; margin-top: 6px; }
.parts th { font-weight: normal; font-size: 0.9em; }
.parts td, .parts th { white-space: nowrap; }
.parts td + td, .parts th + th { text-align: right; padding: 2px 0 2px 12px; width: 1%; }
.limit { margin: 0 0 10px; }
.limit .head { display: flex; justify-content: space-between; gap: 12px; margin: 0 0 4px; font-variant-numeric: tabular-nums; }
.limit .sub { margin: 4px 0 0; font-size: 0.9em; }
svg.narrow { display: none; }
@media (max-width: ${NARROW_MAX_PX}px) {
  body { padding: 0 12px 12px; }
  svg.wide { display: none; }
  svg.narrow { display: block; }
  h2 { margin-top: 16px; }
}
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
    chartSvg(key, shown, now, WIDE, "wide") +
    chartSvg(key, shown, now, NARROW, "narrow") +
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

/**
 * The whole page: both charts and the week in detail, or `message` when there is nothing to draw. No script; one style
 * block, by nonce.
 */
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
      weekDetail(input.snapshot, now) +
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
    `<body>${input.untitled ? "" : "<h1>Claude usage</h1>"}${body}</body></html>`
  );
}
