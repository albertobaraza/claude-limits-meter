// The usage charts (src/chart.ts): SVG lines in a page that runs no script.
const test = require("node:test");
const assert = require("node:assert/strict");
const { NARROW, WIDE, chartMessage, chartPage, chartSvg, summary, projection, paceAt } = require("../../out/chart.js");
const { addReading, maxGapMs } = require("../../out/history.js");

const MIN = 60_000;
const HOUR = 60 * MIN;
const RESET = Date.parse("2026-01-01T15:00:00Z");
const START = RESET - 5 * HOUR;
const WEEK_RESET = RESET + 3 * 24 * HOUR;

const run = (from, to, pct, gap = false) => ({ from, to, pct, gap });
const series = (...runs) => ({ resetsAt: RESET, runs });

test("the steady pace goes from 0% at the window's start to 100% at its reset", () => {
  assert.equal(paceAt({ resetsAt: RESET }, "fiveHour", START), 0);
  assert.equal(paceAt({ resetsAt: RESET }, "fiveHour", START + 2.5 * HOUR), 50);
  assert.equal(paceAt({ resetsAt: RESET }, "fiveHour", RESET), 100);
});

test("the projection carries the pace so far to the reset: when it reaches 100%, or where it ends", () => {
  // 60% two hours in: 100% at 3h20m in, before the reset
  assert.deepEqual(projection(series(run(START, START + 2 * HOUR, 60)), "fiveHour"), { full: START + 200 * MIN });
  // 20% two and a half hours in: 40% at the reset
  assert.deepEqual(projection(series(run(START, START + 2.5 * HOUR, 20)), "fiveHour"), { atReset: 40 });
  assert.deepEqual(projection(series(run(START + HOUR, START + HOUR, 0)), "fiveHour"), { atReset: 0 });
  assert.equal(projection(series(), "fiveHour"), undefined);
});

test("the summary says where the window stands against the steady pace and where it is heading", () => {
  assert.match(summary("fiveHour", series(run(START, START + 2.5 * HOUR, 60))), /^60% at \d\d:\d\d, 10 points over the steady pace\. At this pace, 100% at \d\d:\d\d\.$/);
  assert.match(summary("fiveHour", series(run(START, START + 2.5 * HOUR, 20))), /30 points under the steady pace\. At this pace, about 40% at the reset\.$/);
  assert.match(summary("fiveHour", series(run(START, START + 2.5 * HOUR, 50))), /, on the steady pace\./);
  assert.match(summary("fiveHour", series(run(START, START + 2.5 * HOUR, 51))), /, 1 point over the steady pace\./);
  assert.match(summary("fiveHour", series(run(START, START + 2.5 * HOUR, 49))), /, 1 point under the steady pace\./);
  assert.equal(summary("fiveHour", series()), "No readings in this window yet.");
  assert.match(summary("sevenDay", { resetsAt: WEEK_RESET, runs: [run(RESET, RESET, 30)] }), /^30% at (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d/);
});

test("the chart draws the line, the dashed pace and a dotted line across a long gap", () => {
  const svg = chartSvg(
    "fiveHour",
    series(run(START + 10 * MIN, START + 60 * MIN, 20), run(START + 61 * MIN, START + 70 * MIN, 22), run(START + 2 * HOUR, START + 2 * HOUR, 30, true)),
    START + 2 * HOUR + 5 * MIN,
  );
  assert.match(svg, /^<svg viewBox="0 0 640 200" role="img" aria-label="Session \(5h\): 30% at \d\d:\d\d, steady pace there 40%">/);
  assert.equal(svg.match(/class="pace"/g).length, 1);
  assert.equal(svg.match(/class="usage"/g).length, 1, "one path");
  assert.equal(svg.match(/class="usage" d="M[^"]*"/)[0].match(/M/g).length, 2, "broken once, at the gap");
  assert.equal(svg.match(/class="across"/g).length, 1, "a dotted line across the gap");
  assert.equal(svg.match(/class="area" d="M[^"]*Z"/)[0].match(/M/g).length, 1, "one area under the whole line, closed");
  assert.doesNotMatch(svg, /pattern/, "no hatching");
  assert.doesNotMatch(svg, /class="now"/, "the last reading is 5 minutes old: the dot is now");
  assert.equal(svg.match(/class="hit"/g).length, 3, "every run says what was read when hovered");
  assert.match(svg, /<title>20%, \d\d:\d\d–\d\d:\d\d<\/title>/);
  assert.match(svg, /<title>30% at \d\d:\d\d<\/title>/);
  const marks = svg.match(/class="tick"/g).length;
  assert.ok(marks >= 5 && marks <= 7, `an hour mark every hour of the window, and its ends where they are far from one: ${marks}`);
});

test("an end of the session that is half an hour or more from an hour mark gets a mark of its own, with its time", () => {
  // Local times, so the marks fall the same in every time zone.
  const axis = (hour, minute) => {
    const svg = chartSvg("fiveHour", { resetsAt: new Date(2026, 0, 1, hour, minute).getTime(), runs: [] }, 0);
    return [...svg.matchAll(/<text class="axis" x="([\d.]+)" y="194" text-anchor="middle">([^<]*)<\/text>/g)].map((m) => `${m[2]}@${m[1]}`);
  };
  // 18:50 to 23:50: the last hour mark is 50 minutes before the end, the first 10 minutes after the start
  assert.deepEqual(axis(23, 50), ["19:00@59.5", "20:00@176.3", "21:00@293.1", "22:00@409.9", "23:00@526.7", "23:50@624"]);
  // 18:20 to 23:20: the other way round
  assert.deepEqual(axis(23, 20).map((t) => t.split("@")[0]), ["18:20", "19:00", "20:00", "21:00", "22:00", "23:00"]);
  assert.equal(axis(23, 20)[0], "18:20@40");
  // on the half hour both ends are far enough; on the hour both are marks already
  assert.deepEqual(axis(23, 30).map((t) => t.split("@")[0]), ["18:30", "19:00", "20:00", "21:00", "22:00", "23:00", "23:30"]);
  assert.deepEqual(axis(23, 0).map((t) => t.split("@")[0]), ["18:00", "19:00", "20:00", "21:00", "22:00", "23:00"]);
});

test("the week's ends are marked with the weekday and the time, when they are far from a midnight", () => {
  const svg = chartSvg("sevenDay", { resetsAt: new Date(2026, 0, 12, 8, 0).getTime(), runs: [] }, 0);
  const labels = [...svg.matchAll(/text-anchor="middle">([^<]*)<\/text>/g)].map((m) => m[1]);
  // Mon 08:00 to Mon 08:00: 16 hours to the first midnight is under a tenth of the week, 8 hours after the last is too
  assert.deepEqual(labels, ["Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Mon"]);
  const late = chartSvg("sevenDay", { resetsAt: new Date(2026, 0, 12, 18, 0).getTime(), runs: [] }, 0);
  assert.match(late, /text-anchor="middle">Mon 18:00<\/text><line class="pace"/, "18 hours after the last midnight");
  // a reset no clock can hold (a corrupt shared file) has no marks at all, and draws without them
  assert.doesNotMatch(chartSvg("fiveHour", { resetsAt: 1e300, runs: [] }, 0), /class="tick"/);
});

test("a narrow chart is drawn for a side bar's width, and marks the ends of its axis only where there is room", () => {
  assert.equal(WIDE, 640);
  assert.equal(NARROW, 320);
  const axis = (hour, minute) => {
    const svg = chartSvg("fiveHour", { resetsAt: new Date(2026, 0, 1, hour, minute).getTime(), runs: [] }, 0, NARROW, "narrow");
    assert.match(svg, /^<svg class="narrow" viewBox="0 0 320 200" /);
    return [...svg.matchAll(/<text class="axis" x="([\d.]+)" y="194" text-anchor="middle">([^<]*)<\/text>/g)].map((m) => `${m[2]}@${m[1]}`);
  };
  // the same 18:50 to 23:50 as on the wide chart, in half the room: 23:50 is 50 minutes from 23:00, as far as on the wide
  // one, but 50 minutes are now only 44 units, too close for two labels
  assert.deepEqual(axis(23, 50), ["19:00@48.8", "20:00@101.6", "21:00@154.4", "22:00@207.2", "23:00@260"]);
  // an hour from a mark is room enough
  assert.deepEqual(axis(23, 0).map((t) => t.split("@")[0]), ["18:00", "19:00", "20:00", "21:00", "22:00", "23:00"]);
  const plotEnd = 320 - 16;
  assert.ok(axis(23, 0).every((t) => Number(t.split("@")[1]) <= plotEnd), "every mark within the plot");
});

test("the page shows the narrow charts, with less padding, at a side bar's width", () => {
  const page = chartPage({ nonce: "n", snapshot: { fiveHour: 12, fiveHourReset: new Date(RESET).toISOString(), checkedAt: START }, now: START + HOUR });
  assert.match(page, /svg\.narrow \{ display: none; \}\n@media \(max-width: 480px\) \{[^}]*\}\s*svg\.wide \{ display: none; \}\s*svg\.narrow \{ display: block; \}/);
});

test("a page for a view leaves out its title, which the view already has", () => {
  assert.match(chartPage({ nonce: "n", now: 0, untitled: true }), /<body><div class="legend">/);
  assert.match(chartPage({ nonce: "n", message: "No login", now: 0, untitled: true }), /<body><p class="empty">No login<\/p><\/body>/);
  assert.match(chartPage({ nonce: "n", message: "No login", now: 0 }), /<body><h1>Claude usage<\/h1><p class="empty">/);
});

test("a short gap leaves the line unbroken, and what is short depends on the window", () => {
  // 4 minutes with no reading: past maxGapMs(60 s), under 2% of the 5-hour window
  const svg = chartSvg("fiveHour", series(run(START, START + HOUR, 10), run(START + 64 * MIN, START + 2 * HOUR, 12, true)), START + 2 * HOUR);
  assert.equal(svg.match(/class="usage" d="M[^"]*"/)[0].match(/M/g).length, 1, "one unbroken line");
  assert.doesNotMatch(svg, /class="across"/);
  // the same 4 minutes are nothing in the week, and 4 hours there is a gap
  const week = (gapMs) => ({ resetsAt: WEEK_RESET, runs: [run(RESET, RESET + HOUR, 10), run(RESET + HOUR + gapMs, RESET + 6 * HOUR, 12, true)] });
  assert.doesNotMatch(chartSvg("sevenDay", week(4 * MIN), RESET + 6 * HOUR), /class="across"/);
  assert.match(chartSvg("sevenDay", week(4 * HOUR), RESET + 6 * HOUR), /class="across"/);
});

test("a line marks now when it is well past the last reading, or when there is none", () => {
  const twoHoursOld = chartSvg("fiveHour", series(run(START, START + HOUR, 10)), START + 3 * HOUR);
  assert.match(twoHoursOld, /<line class="now"[^>]*><title>Now<\/title><\/line>/);
  assert.match(chartSvg("fiveHour", series(), START + HOUR), /class="now"/);
});

test("a chart with no readings draws neither a line nor an area", () => {
  const svg = chartSvg("fiveHour", series(), START + HOUR);
  assert.doesNotMatch(svg, /class="(usage|area|dot)"/);
  assert.match(svg, /class="pace"/);
});

test("the readings table has a row each time the usage changed, and none for a stretch with no readings", () => {
  const at = (m) => START + m * MIN;
  const runs = [
    run(at(0), at(5), 0),
    run(at(6), at(10), 1),
    run(at(13), at(20), 1, true), // 3 minutes: too short to show, and the same 1%
    run(at(21), at(21), 2),
    run(at(51), at(55), 2, true), // 30 minutes: shown
  ];
  const page = chartPage({ nonce: "n", history: { fiveHour: series(...runs) }, now: at(60) });
  const table = page.match(/<summary>Readings<\/summary><table>.*?<\/table>/)[0];
  const cells = [...table.matchAll(/<tr><td>[^<]*<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => m[1]);
  assert.deepEqual(cells, ["0%", "1%", "2%"], "the 2% read again after the gap is not a change");
  assert.equal(table.match(/<tr>/g).length, 4, "the header, and nothing but those rows");
  assert.match(table, /<tr><td>\d\d:\d\d<\/td><td>1%<\/td><\/tr>/, "one time, not a range");
  assert.doesNotMatch(page, /No readings \d/);
});

test("the legend names the dotted line only on a page that draws one", () => {
  const at = (m) => START + m * MIN;
  const page = (...runs) => chartPage({ nonce: "n", history: { fiveHour: series(...runs) }, now: at(120) });
  const dotted = /class="across"[^>]*\/><\/svg>No readings for a while/;
  assert.match(page(run(at(0), at(5), 0), run(at(60), at(61), 2, true)), dotted);
  assert.doesNotMatch(page(run(at(0), at(5), 0), run(at(6), at(61), 2)), dotted);
  assert.doesNotMatch(page(run(at(0), at(5), 0), run(at(8), at(61), 2, true)), dotted, "3 minutes: too short to draw");
  assert.match(page(run(at(0), at(5), 0)), />Used<\/span>.*Steady pace to 100% at the reset<\/span><\/div>/);
});

test("the page is centred in the tab", () => {
  assert.match(chartPage({ nonce: "n", now: 0 }), /body \{[^}]*max-width: 900px; margin: 0 auto; \}/);
});

// ── the week in detail ──

const WEEK_ISO = new Date(WEEK_RESET).toISOString();
const reading = (breakdown, over = {}) => ({
  fiveHour: 10,
  fiveHourReset: new Date(RESET).toISOString(),
  sevenDay: 43,
  sevenDayReset: WEEK_ISO,
  checkedAt: START + HOUR,
  breakdown,
  ...over,
});
const detailOf = (snapshot, now = START + HOUR) => chartPage({ nonce: "n", snapshot, now }).match(/<h2>This week in detail<\/h2>.*<\/div>(?=<p class="note">)/)?.[0];
const PRODUCTS = [
  { name: "Claude Code", share: 91, ofWeek: 39 },
  { name: "Chats", share: 3, ofWeek: 1 },
  { name: "Cowork", share: 6, ofWeek: 3 },
  { name: "Other", share: 0, ofWeek: 0 },
];
/** The parts of a split, as "class name share ofWeek", from the table under its bar. */
const rowsOf = (html, title) =>
  [...html.match(new RegExp(`<h3>${title}</h3>.*?</table>`))[0].matchAll(/<rect class="(\w+)" width="10"[^>]*\/><\/svg>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td>/g)].map((m) => m.slice(1).join(" "));

test("the week in detail shows a model's own limit as a meter, with its reset", () => {
  const detail = detailOf(reading({ models: [{ name: "Opus", pct: 51, resetsAt: WEEK_ISO }, { name: "Sonnet", pct: 95 }, { name: "Haiku", pct: 0 }] }));
  assert.match(detail, /<p class="sub">43% of the weekly limit used, as Claude reported it at \d\d:\d\d\.<\/p>/);
  assert.match(detail, /<h3>Model limits<\/h3>/);
  assert.match(detail, /<span>Opus<\/span><span>51%<\/span><\/p><svg class="bar"[^>]*aria-label="Opus: 51% of its own limit"><rect class="track" width="300"[^>]*\/><rect class="s1" width="153" /);
  assert.match(detail, /<p class="sub">Resets \w{3} \d\d:\d\d, in 3d 4h\.<\/p>/);
  assert.match(detail, /<span>Sonnet<\/span><span>95%<\/span>.*?<rect class="full" width="285"[^>]*\/><\/svg><\/div>/, "near its limit, and no reset given");
  assert.match(detail, /<span>Haiku<\/span><span>0%<\/span><\/p><svg[^>]*><rect class="track"[^>]*\/><\/svg>/, "nothing used: the track alone");
  assert.doesNotMatch(detail, /Usage by/, "no share given: nothing to split");
});

test("the week's usage is split by model when a limit says how much of the week it is, the rest as other models", () => {
  const detail = detailOf(reading({ models: [{ name: "Opus", pct: 51, ofWeek: 26 }, { name: "Sonnet", pct: 5 }] }));
  assert.deepEqual(rowsOf(detail, "Usage by model"), ["s1 Opus 60% 26%", "rest Other models 40% 17%"]);
  assert.match(detail, /aria-label="Usage by model: Opus 60%, Other models 40%"/);
  assert.match(detail, /<title>Opus: 60% of the usage, 26% of the weekly limit<\/title>/);
  // one model for all of it: the rest is nothing, and nothing is drawn for it
  assert.deepEqual(rowsOf(detailOf(reading({ models: [{ name: "Opus", pct: 90, ofWeek: 43 }] })), "Usage by model"), ["s1 Opus 100% 43%"]);
  // numbers that do not fit the week's total, or no usage to split: no split
  assert.doesNotMatch(detailOf(reading({ models: [{ name: "Opus", pct: 90, ofWeek: 60 }] })), /Usage by model/);
  assert.doesNotMatch(detailOf(reading({ models: [{ name: "Opus", pct: 0, ofWeek: 0 }] }, { sevenDay: 0 })), /Usage by model/);
});

test("the week's usage is split by product: a part for each that used something, widths by share, colours by Claude's order", () => {
  const detail = detailOf(reading({ products: PRODUCTS }));
  assert.deepEqual(rowsOf(detail, "Usage by product"), ["s1 Claude Code 91% 39%", "s2 Chats 3% 1%", "s3 Cowork 6% 3%"]);
  const bar = detail.match(/<svg class="bar" viewBox="0 0 300 8" preserveAspectRatio="none" role="img" aria-label="Usage by product: Claude Code 91%, Chats 3%, Cowork 6%">(.*?)<\/svg>/)[1];
  const rects = [...bar.matchAll(/<rect class="(\w+)" x="([\d.]+)" width="([\d.]+)"/g)].map((m) => [m[1], Number(m[2]), Number(m[3])]);
  assert.deepEqual(rects.map((r) => r[0]), ["s1", "s2", "s3"]);
  const end = rects[2][1] + rects[2][2];
  assert.ok(Math.abs(end - 300) < 0.5, `the parts fill the bar: ${end}`);
  assert.ok(rects[0][2] > 250 && rects[1][2] >= 2 && rects[2][2] > rects[1][2], "by share, and the smallest still to be seen");
  assert.ok(Math.abs(rects[1][1] - (rects[0][2] + 2)) < 0.11, "a gap between two parts");
  // a product at zero keeps its place in the order, so the others keep their colours
  const fewer = detailOf(reading({ products: [PRODUCTS[0], { name: "Chats", share: 0, ofWeek: 0 }, PRODUCTS[2]] }));
  assert.deepEqual(rowsOf(fewer, "Usage by product"), ["s1 Claude Code 91% 39%", "s3 Cowork 6% 3%"]);
});

test("a split has five colours: what is past them, and what Claude calls other, is one grey part", () => {
  const products = [...Array.from({ length: 7 }, (_, i) => ({ name: `P${i + 1}`, share: 10, ofWeek: 4 })), { name: "Other", share: 30, ofWeek: 12 }];
  assert.deepEqual(rowsOf(detailOf(reading({ products })), "Usage by product"), [
    "s1 P1 10% 4%",
    "s2 P2 10% 4%",
    "s3 P3 10% 4%",
    "s4 P4 10% 4%",
    "s5 P5 10% 4%",
    "rest Other 50% 20%",
  ]);
  const other = [{ name: "Claude Code", share: 80, ofWeek: 30 }, { name: "Other", share: 20, ofWeek: 13 }];
  assert.deepEqual(rowsOf(detailOf(reading({ products: other })), "Usage by product"), ["s1 Claude Code 80% 30%", "rest Other 20% 13%"]);
});

test("the week in detail is left out when the reading says nothing of it, or its week is over", () => {
  const snapshot = reading({ models: [{ name: "Opus", pct: 51 }], products: PRODUCTS });
  assert.ok(detailOf(snapshot));
  assert.equal(detailOf(reading(undefined)), undefined);
  assert.equal(detailOf(reading({ products: [{ name: "Other", share: 0, ofWeek: 0 }] })), undefined, "nothing used anywhere");
  assert.equal(detailOf(snapshot, WEEK_RESET + 1), undefined);
  assert.equal(detailOf({ ...snapshot, sevenDayReset: null }), undefined);
  assert.doesNotMatch(chartPage({ nonce: "n", message: "No login", snapshot, now: START }), /This week in detail/);
});

test("a name Claude gave is escaped wherever the page shows it", () => {
  const evil = `<img src=x onerror=1>"&`;
  const page = chartPage({ nonce: "n", snapshot: reading({ models: [{ name: evil, pct: 5, ofWeek: 5 }], products: [{ name: evil, share: 100, ofWeek: 43 }] }), now: START + HOUR });
  assert.doesNotMatch(page, /<img|onerror=1>"/);
  assert.ok(page.split("&lt;img src=x onerror=1&gt;&quot;&amp;").length > 6, "in the meter, both bars and both tables");
});

test("a reading over 100% stretches the scale instead of leaving the chart", () => {
  const svg = chartSvg("fiveHour", series(run(START, START + HOUR, 120)), START + HOUR);
  assert.match(svg, /<text class="axis" x="34" y="\d+(\.\d)?" text-anchor="end">100%<\/text>/);
  const ys = [...svg.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(ys.every((y) => y >= 10), "the line stays inside the plot");
});

test("the week's chart marks each day, and draws no 'now' outside the window", () => {
  const week = { resetsAt: WEEK_RESET, runs: [run(WEEK_RESET - 6 * 24 * HOUR, WEEK_RESET - 6 * 24 * HOUR, 5)] };
  const svg = chartSvg("sevenDay", week, WEEK_RESET + 1);
  const days = svg.match(/class="tick"/g).length;
  assert.ok(days === 7 || days === 8, `${days} day marks`);
  assert.match(svg, />(Sun|Mon|Tue|Wed|Thu|Fri|Sat)<\/text>/);
  assert.doesNotMatch(svg, /class="now"/);
});

test("the page has both charts, a strict policy, no script, and the one style block by nonce", () => {
  const now = START + 2 * HOUR;
  const reading = (minutes, pct) => ({
    fiveHour: pct,
    fiveHourReset: new Date(RESET).toISOString(),
    sevenDay: 33,
    sevenDayReset: new Date(WEEK_RESET).toISOString(),
    checkedAt: START + minutes * MIN,
  });
  let history;
  for (const [m, p] of [[100, 30], [101, 31], [119, 40]]) history = addReading(history, reading(m, p), maxGapMs(MIN));
  const page = chartPage({ nonce: "n0nce", history, snapshot: reading(119, 40), now });
  assert.match(page, /^<!DOCTYPE html>/);
  assert.match(page, /content="default-src 'none'; style-src 'nonce-n0nce';"/);
  assert.equal(page.match(/<style/g).length, 1);
  assert.match(page, /<style nonce="n0nce">/);
  assert.doesNotMatch(page, /<script|javascript:|\son\w+=/i);
  assert.match(page, /<h2>Session \(5h\)<\/h2><p class="sub">40% at \d\d:\d\d, /);
  assert.match(page, /Resets (\w{3} )?\d\d:\d\d, in 3h 0m\./);
  assert.match(page, /<h2>Weekly \(7d\)<\/h2>/);
  assert.equal(page.match(/<svg class="wide" viewBox="0 0 640 200"/g).length, 2);
  assert.equal(page.match(/<svg class="narrow" viewBox="0 0 320 200"/g).length, 2, "each chart drawn for a side bar too");
  assert.match(page, /<body><h1>Claude usage<\/h1>/);
  assert.match(page, /<details><summary>Readings<\/summary>/, "the numbers as a table, too");
  assert.match(page, /summary \{ cursor: pointer;/, "the Readings toggle shows a hand, like any link");
  assert.match(page, /this page never asks for a reading/);
  assert.match(page, /Last checked \d\d:\d\d\./);
});

test("a window with no readings kept draws its pace on an empty chart; one with no window running says so", () => {
  const now = START + HOUR;
  const snapshot = { fiveHour: 12, fiveHourReset: new Date(RESET).toISOString(), sevenDay: 0, sevenDayReset: null, checkedAt: now };
  const page = chartPage({ nonce: "x", snapshot, now });
  assert.match(page, /No readings in this window yet\. Resets/);
  assert.equal(page.match(/<svg class="wide" viewBox="0 0 640 200"/g).length, 1);
  assert.match(page, /<h2>Weekly \(7d\)<\/h2><p class="empty">No window running/);
  assert.doesNotMatch(page, /<details>/, "no table without readings");
});

test("a window that has reset is not drawn, even if its readings are still in the file", () => {
  const history = { fiveHour: { resetsAt: RESET, runs: [run(START, START, 10)] } };
  const page = chartPage({ nonce: "x", history, now: RESET + 1 });
  assert.match(page, /<h2>Session \(5h\)<\/h2><p class="empty">No window running/);
});

test("a state with no login to look readings up by says why there are no charts", () => {
  assert.match(chartMessage({ status: "loading" }), /^Reading the usage/);
  assert.match(chartMessage({ status: "noCreds" }), /^No Claude Code login found/);
  assert.match(chartMessage({ status: "expired" }), /has expired/);
  assert.match(chartMessage({ status: "error", error: "x" }), /^No reading yet for this login/);
  assert.equal(chartMessage({ status: "error", error: "x", login: "abc" }), undefined);
  assert.equal(chartMessage({ status: "ok", login: "abc", snapshot: { fiveHour: 1, sevenDay: 1, checkedAt: 0 } }), undefined);
  assert.equal(chartMessage({ status: "rateLimited", login: "abc", retryAt: 1, rateLimitStreak: 1 }), undefined);
});

test("a message replaces the charts, escaped", () => {
  const page = chartPage({ nonce: "x", message: "No <login> & no charts", now: 0 });
  assert.match(page, /<p class="empty">No &lt;login&gt; &amp; no charts<\/p>/);
  assert.doesNotMatch(page, /<svg viewBox="0 0 640/);
});
