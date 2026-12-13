// The usage charts (src/chart.ts): SVG lines in a page that runs no script.
const test = require("node:test");
const assert = require("node:assert/strict");
const { chartMessage, chartPage, chartSvg, summary, projection, paceAt } = require("../../out/chart.js");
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
