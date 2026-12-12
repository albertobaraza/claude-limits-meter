// How numbers and times are written (src/format.ts).
const test = require("node:test");
const assert = require("node:assert/strict");
const { bar, pct, clockTime, duration, span, timeLeft, resetClock, resetMs, weekday, weekdayClock, dayClock } = require("../../out/format.js");

const NOW = Date.parse("2026-01-01T00:00:00Z");

test("clockTime is the local 24-hour time, zero-padded", () => {
  assert.equal(clockTime(new Date(2026, 0, 1, 14, 32, 59).getTime()), "14:32");
  assert.equal(clockTime(new Date(2026, 0, 1, 0, 5).getTime()), "00:05");
  assert.equal(clockTime(new Date(2026, 0, 1, 9, 0).getTime()), "09:00");
});

test("bar fills to the percentage, clamped; pct truncates, so 89.9 stays under 90", () => {
  assert.equal(bar(0), "▱▱▱▱▱▱▱▱▱▱");
  assert.equal(bar(42), "▰▰▰▰▱▱▱▱▱▱");
  assert.equal(bar(100), "▰▰▰▰▰▰▰▰▰▰");
  assert.equal(bar(250), "▰▰▰▰▰▰▰▰▰▰", "clamped");
  assert.equal(pct(7.9), "7%");
  assert.equal(pct(89.9), "89%");
  assert.equal(pct(100), "100%");
});

test("a length of time is given to its two largest units, in seconds only under a minute for span", () => {
  assert.equal(span(0), "0s");
  assert.equal(span(-5_000), "0s");
  assert.equal(span(59_999), "59s");
  assert.equal(span(60_000), "1m");
  assert.equal(span(3_600_000), "1h 0m");
  assert.equal(span(26 * 3_600_000 + 59 * 60_000), "1d 2h");
  assert.equal(duration(59_999), "0m");
  assert.equal(duration(-5_000), "0m");
  assert.equal(duration(3_600_000), "1h 0m");
});

test("timeLeft counts down to a reset, says now once it is past, and ? when it is unknown", () => {
  const iso = (ms) => new Date(NOW + ms).toISOString();
  assert.equal(timeLeft(undefined, NOW), "?");
  assert.equal(timeLeft(null, NOW), "?");
  assert.equal(timeLeft("garbage", NOW), "?");
  assert.equal(timeLeft(iso(-5000), NOW), "now");
  assert.equal(timeLeft(iso(500), NOW), "now");
  assert.equal(timeLeft(iso(30_000), NOW), "0m");
  assert.equal(timeLeft(iso(5 * 60_000), NOW), "5m");
  assert.equal(timeLeft(iso((2 * 60 + 13) * 60_000), NOW), "2h 13m");
  assert.equal(timeLeft(iso((4 * 24 + 2) * 3_600_000), NOW), "4d 2h");
  const micros = new Date(NOW + 90 * 60_000).toISOString().replace("Z", "123+00:00"); // API timestamps carry microseconds
  assert.equal(timeLeft(micros, NOW), "1h 30m");
});

test("resetClock is the local time a window resets at, with the weekday when it is not today", () => {
  const at = (...parts) => new Date(...parts).toISOString(); // local times, so the test holds in any time zone
  const now = new Date(2026, 0, 1, 10, 0).getTime(); // a Thursday
  assert.equal(resetClock(at(2026, 0, 1, 15, 40, 30), now), "15:40", "today: the time alone, to the minute");
  assert.equal(resetClock(at(2026, 0, 1, 23, 59), now), "23:59");
  assert.equal(resetClock(at(2026, 0, 2, 0, 30), now), "Fri 00:30", "a session that resets after midnight");
  assert.equal(resetClock(at(2026, 0, 5, 3, 0), now), "Mon 03:00");
  assert.equal(resetClock(at(2026, 0, 8, 9, 0), now), "Thu 09:00", "a week on is not today, though it is the same weekday");
  assert.equal(resetClock(at(2026, 0, 1, 10, 0), now), "now");
  assert.equal(resetClock(at(2026, 0, 1, 9, 0), now), "now", "a reset that has passed");
  assert.equal(resetClock(undefined, now), "?");
  assert.equal(resetClock(null, now), "?");
  assert.equal(resetClock("garbage", now), "?");
  const micros = at(2026, 0, 1, 11, 30).replace("Z", "123+00:00"); // API timestamps carry microseconds
  assert.equal(resetClock(micros, now), "11:30");
});

test("a reset is read once: epoch ms, or NaN when Claude gave none or one that cannot be read", () => {
  assert.equal(resetMs("2026-01-01T05:00:00+00:00"), Date.parse("2026-01-01T05:00:00Z"));
  for (const none of [null, undefined, "", "soon"]) assert.ok(Number.isNaN(resetMs(none)), String(none));
});

test("a time is given with its weekday when it is not today's", () => {
  const thursday = new Date(2026, 0, 1, 15, 40).getTime();
  assert.equal(weekday(thursday), "Thu");
  assert.equal(weekdayClock(thursday), "Thu 15:40");
  assert.equal(dayClock(thursday, new Date(2026, 0, 1, 9, 0).getTime()), "15:40");
  assert.equal(dayClock(thursday, new Date(2025, 11, 31, 23, 0).getTime()), "Thu 15:40");
});
