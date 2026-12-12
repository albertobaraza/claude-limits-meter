// The usage charts (src/chart.ts): SVG lines in a page that runs no script.
const test = require("node:test");
const assert = require("node:assert/strict");
const { chartPage, chartSvg, summary, projection, paceAt } = require("../../out/chart.js");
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
  assert.equal(summary("fiveHour", series()), "No readings in this window yet.");
  assert.match(summary("sevenDay", { resetsAt: WEEK_RESET, runs: [run(RESET, RESET, 30)] }), /^30% at (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d/);
});

test("the chart draws the line, the dashed pace, a dotted line across a long gap and a strip of when it was checked", () => {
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
  assert.equal(svg.match(/class="track"/g).length, 1);
  assert.equal(svg.match(/class="checked"/g).length, 2, "the strip has a hole where nobody was checking");
  assert.match(svg, /<title>Checked \d\d:\d\d–\d\d:\d\d<\/title>/);
  assert.match(svg, /<title>Checked at \d\d:\d\d<\/title>/);
  assert.doesNotMatch(svg, /pattern/, "no hatching");
  assert.match(svg, /class="now"/, "now is inside the window");
  assert.equal(svg.match(/class="hit"/g).length, 3, "every run says what was read when hovered");
  assert.match(svg, /<title>20%, \d\d:\d\d–\d\d:\d\d<\/title>/);
  assert.match(svg, /<title>30% at \d\d:\d\d<\/title>/);
  const hours = svg.match(/class="tick"/g).length;
  assert.ok(hours === 5 || hours === 6, `an hour mark every hour of the window: ${hours}`);
});

test("a short gap is a hole in the strip, but the line goes on unbroken", () => {
  // 4 minutes with no reading: past maxGapMs(60 s), under 2% of the 5-hour window
  const svg = chartSvg("fiveHour", series(run(START, START + HOUR, 10), run(START + 64 * MIN, START + 2 * HOUR, 12, true)), START + 2 * HOUR);
  assert.equal(svg.match(/class="usage" d="M[^"]*"/)[0].match(/M/g).length, 1, "one unbroken line");
  assert.doesNotMatch(svg, /class="across"/);
  assert.equal(svg.match(/class="checked"/g).length, 2, "the strip still shows the hole");
  // the same 4 minutes are nothing in the week, and 4 hours there is a gap
  const week = (gapMs) => ({ resetsAt: WEEK_RESET, runs: [run(RESET, RESET + HOUR, 10), run(RESET + HOUR + gapMs, RESET + 6 * HOUR, 12, true)] });
  assert.doesNotMatch(chartSvg("sevenDay", week(4 * MIN), RESET + 6 * HOUR), /class="across"/);
  assert.match(chartSvg("sevenDay", week(4 * HOUR), RESET + 6 * HOUR), /class="across"/);
});

test("a chart with no readings draws neither a line nor an area", () => {
  const svg = chartSvg("fiveHour", series(), START + HOUR);
  assert.doesNotMatch(svg, /class="(usage|area|checked|dot)"/);
  assert.match(svg, /class="track"/);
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
  assert.equal(page.match(/<svg viewBox="0 0 640 200"/g).length, 2);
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
  assert.equal(page.match(/<svg viewBox="0 0 640 200"/g).length, 1);
  assert.match(page, /<h2>Weekly \(7d\)<\/h2><p class="empty">No window running/);
  assert.doesNotMatch(page, /<details>/, "no table without readings");
});

test("a window that has reset is not drawn, even if its readings are still in the file", () => {
  const history = { fiveHour: { resetsAt: RESET, runs: [run(START, START, 10)] } };
  const page = chartPage({ nonce: "x", history, now: RESET + 1 });
  assert.match(page, /<h2>Session \(5h\)<\/h2><p class="empty">No window running/);
});

test("a message replaces the charts, escaped", () => {
  const page = chartPage({ nonce: "x", message: "No <login> & no charts", now: 0 });
  assert.match(page, /<p class="empty">No &lt;login&gt; &amp; no charts<\/p>/);
  assert.doesNotMatch(page, /<svg viewBox="0 0 640/);
});
