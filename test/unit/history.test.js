// What the charts keep (src/history.ts): the current window's readings of each limit, and nothing older.
const test = require("node:test");
const assert = require("node:assert/strict");
const { addReading, current, parseHistory, maxGapMs, MAX_RUNS, WINDOW_MS } = require("../../out/history.js");

const MIN = 60_000;
const GAP = maxGapMs(MIN);
const T0 = Date.parse("2026-01-01T10:00:00Z");
const FIVE_RESET = new Date(T0 + 4 * 60 * MIN).toISOString();
const WEEK_RESET = new Date(T0 + 3 * 24 * 60 * MIN).toISOString();

const at = (minutes, fiveHour, sevenDay = 20, resets = {}) => ({
  fiveHour,
  sevenDay,
  fiveHourReset: FIVE_RESET,
  sevenDayReset: WEEK_RESET,
  ...resets,
  checkedAt: T0 + minutes * MIN,
});

/** The readings one after another, as the checks would record them. */
const record = (...readings) => readings.reduce((h, r) => addReading(h, r, GAP), undefined);

test("two missed checks and some slack are still one unbroken line", () => {
  assert.equal(maxGapMs(MIN), 150_000);
});

test("readings at one percentage are one run, from the first to the last", () => {
  const h = record(at(0, 10), at(1, 10.4), at(2, 10.9));
  assert.deepEqual(h.fiveHour, { resetsAt: Date.parse(FIVE_RESET), runs: [{ from: T0, to: T0 + 2 * MIN, pct: 10, gap: false }] });
  assert.deepEqual(h.sevenDay.runs, [{ from: T0, to: T0 + 2 * MIN, pct: 20, gap: false }]);
});

test("a new percentage starts a new run; a silence longer than the gap starts one marked as after a gap", () => {
  const h = record(at(0, 10), at(1, 11), at(2, 11), at(30, 11), at(31, 14));
  assert.deepEqual(h.fiveHour.runs, [
    { from: T0, to: T0, pct: 10, gap: false },
    { from: T0 + MIN, to: T0 + 2 * MIN, pct: 11, gap: false },
    { from: T0 + 30 * MIN, to: T0 + 30 * MIN, pct: 11, gap: true },
    { from: T0 + 31 * MIN, to: T0 + 31 * MIN, pct: 14, gap: false },
  ]);
});

test("the same reading twice, or an older one, changes nothing", () => {
  const once = record(at(0, 10), at(5, 12));
  assert.deepEqual(addReading(once, at(5, 12), GAP), once);
  assert.deepEqual(addReading(once, at(1, 99), GAP), once);
});

test("a new window drops the old one's readings; a reset reported a few seconds off is the same window", () => {
  const before = record(at(0, 10), at(1, 30));
  const jitter = addReading(before, at(2, 31, 20, { fiveHourReset: new Date(Date.parse(FIVE_RESET) + 2000).toISOString() }), GAP);
  assert.equal(jitter.fiveHour.runs.length, 3, "same window");
  assert.equal(jitter.fiveHour.resetsAt, Date.parse(FIVE_RESET) + 2000, "and its reset is the latest reported");

  const nextReset = new Date(Date.parse(FIVE_RESET) + 5 * 60 * MIN).toISOString();
  const after = addReading(jitter, at(4 * 60 + 10, 2, 20, { fiveHourReset: nextReset }), GAP);
  assert.deepEqual(after.fiveHour.runs, [{ from: T0 + 250 * MIN, to: T0 + 250 * MIN, pct: 2, gap: false }]);
  assert.equal(after.sevenDay.runs.length, 2, "the week goes on");
});

test("a limit with no window running (no reset, or one already past) keeps nothing", () => {
  const h = record(at(0, 10), at(1, 0, 20, { fiveHourReset: null }));
  assert.equal(h.fiveHour, undefined);
  assert.equal(record(at(0, 10, 20, { sevenDayReset: new Date(T0 - 1).toISOString() })).sevenDay, undefined);
  assert.equal(record(at(0, 10, 20, { sevenDayReset: "not a date" })).sevenDay, undefined);
});

test("however long it runs, a window keeps at most MAX_RUNS runs, the newest", () => {
  let h;
  // a new run every 3 minutes for a week: more than any window would hold
  for (let i = 0; i < MAX_RUNS + 50; i++) h = addReading(h, at(i * 3, 50, i % 100), GAP);
  assert.equal(h.sevenDay.runs.length, MAX_RUNS);
  assert.equal(h.sevenDay.runs.at(-1).from, T0 + (MAX_RUNS + 49) * 3 * MIN);
  assert.ok(JSON.stringify(h).length < 40_000, "and the file stays small");
});

test("current() forgets the windows that have reset", () => {
  const h = record(at(0, 10));
  assert.deepEqual(Object.keys(current(h, T0)), ["fiveHour", "sevenDay"]);
  assert.deepEqual(Object.keys(current(h, Date.parse(FIVE_RESET))), ["sevenDay"]);
  assert.deepEqual(current(undefined, T0), {});
});

test("a history read back is what was written; anything else is dropped", () => {
  const h = record(at(0, 10), at(1, 12), at(40, 15));
  assert.deepEqual(parseHistory(JSON.parse(JSON.stringify(h))), h);

  assert.equal(parseHistory(null), undefined);
  assert.equal(parseHistory({ fiveHour: { resetsAt: 1, runs: [] } }), undefined, "no runs");
  assert.equal(parseHistory({ fiveHour: { resetsAt: "x", runs: h.fiveHour.runs } }), undefined, "a reset that is not a number");
  const swapped = [h.fiveHour.runs[1], h.fiveHour.runs[0]];
  assert.equal(parseHistory({ fiveHour: { resetsAt: 1, runs: swapped } }), undefined, "runs out of order");
  const bad = [{ from: 2, to: 1, pct: 3, gap: false }];
  assert.equal(parseHistory({ fiveHour: { resetsAt: 1, runs: bad } }), undefined, "a run that ends before it starts");
  assert.equal(parseHistory({ fiveHour: { resetsAt: 1, runs: [{ from: 1, to: 1, pct: 3, gap: "no" }] } }), undefined);
  assert.deepEqual(Object.keys(parseHistory({ ...h, fiveHour: "junk" })), ["sevenDay"], "one bad window does not lose the other");
});

test("each window lasts as long as Claude's limit", () => {
  assert.equal(WINDOW_MS.fiveHour, 5 * 60 * MIN);
  assert.equal(WINDOW_MS.sevenDay, 7 * 24 * 60 * MIN);
});
