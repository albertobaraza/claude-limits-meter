// Gives the live environment's charts something to draw from the start: the readings of a session and of a week already
// under way, as if VS Code had been checking (with the usual breaks when it was not focused), written to the shared file
// the extension keeps them in. Run by entrypoint.sh before code-server starts, with code-server's own Node. SEED_HISTORY=0
// in scripts/run.sh's environment skips it, for the charts as a new user first sees them.
//
// It writes through the extension's own compiled code (FileSharedStore, addReading: the Dockerfile puts `out/` next to
// this file), so the file is exactly what the extension writes and reads. It holds what that file holds and no token: the
// login's fingerprint, from the fake login the mock wrote, and the readings. They end just under what the mock answers, with
// the same reset times, so the extension's first real check carries the same lines on.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FileSharedStore, loginId } = require("./out/shared.js");
const { addReading, maxGapMs, WINDOW_MS } = require("./out/history.js");

const MIN = 60_000;
const HOUR = 60 * MIN;
const MOCK_SCRIPT_URL = "http://mock:4010/__control/script";
const SHARED_FILE = path.join(os.homedir(), ".local/share/code-server/User/globalStorage/albertobaraza.claude-limits-meter/shared.json");
const LOGIN_FILE = path.join(os.homedir(), ".claude/.credentials.json");
/** What the mock answers when it starts (test/live/mock/server.js), if it cannot be asked. */
const FALLBACK = { fiveHour: 42, sevenDay: 13, fiveHourResetsInMinutes: 150, sevenDayResetsInMinutes: 4 * 24 * 60 };

/** The same numbers on every start: a small linear congruential generator. */
function random(seed) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

/**
 * The minutes a window was checking, from `from` to `to`: a check a minute while focused, in stretches of 10 to 50 minutes,
 * with breaks of 3 to 6 minutes, and now and then of 15 to 45. Outside `awake` hours nobody is checking.
 */
function checkTimes(from, to, awake, rnd) {
  const out = [];
  let t = from;
  while (t < to) {
    const stretchEnd = t + (10 + rnd() * 40) * MIN;
    for (; t < Math.min(stretchEnd, to); t += MIN) if (awake(t)) out.push(t);
    t += (rnd() < 0.25 ? 15 + rnd() * 30 : 3 + rnd() * 3) * MIN;
  }
  return out;
}

/** A series of `times` rising unevenly from 0 to just under `target`, as `addReading` keeps it. */
function series(key, times, target, resetsAt, rnd) {
  const reading = (checkedAt, pct) => ({
    fiveHour: key === "fiveHour" ? pct : 0,
    sevenDay: key === "sevenDay" ? pct : 0,
    checkedAt,
    fiveHourReset: key === "fiveHour" ? new Date(resetsAt).toISOString() : null,
    sevenDayReset: key === "sevenDay" ? new Date(resetsAt).toISOString() : null,
  });
  // Usage comes in bursts: each check adds a random amount, scaled so the last one lands a point under the target.
  const steps = times.map(() => (rnd() < 0.3 ? rnd() * 3 : rnd() * 0.3));
  const total = steps.reduce((a, b) => a + b, 0) || 1;
  const top = Math.max(0, target - 1);
  let history;
  let sum = 0;
  times.forEach((t, i) => {
    sum += steps[i];
    history = addReading(history, reading(t, Math.floor((top * sum) / total)), maxGapMs(MIN));
  });
  return history?.[key];
}

async function mockUsage() {
  try {
    const script = await (await fetch(MOCK_SCRIPT_URL, { signal: AbortSignal.timeout(3000) })).json();
    return script.status === 200 && script.usage ? { ...FALLBACK, ...script.usage } : undefined;
  } catch {
    return FALLBACK;
  }
}

async function main() {
  const { accessToken } = JSON.parse(fs.readFileSync(LOGIN_FILE, "utf8")).claudeAiOauth;
  const usage = await mockUsage();
  if (!usage) return console.log("seed-history: the mock answers no reading, so there is nothing to draw against");
  const now = Date.now();
  const rnd = random(20261212);
  const history = {};

  const fiveReset = now + usage.fiveHourResetsInMinutes * MIN;
  const fiveStart = fiveReset - WINDOW_MS.fiveHour;
  // Someone is working through the session whatever the hour; on the other days of the week, only from 9:00 to 19:00.
  const awake = (t) => t >= fiveStart || (new Date(t).getHours() >= 9 && new Date(t).getHours() < 19);

  if (now - fiveStart > 10 * MIN) {
    history.fiveHour = series("fiveHour", checkTimes(fiveStart + 3 * MIN, now - MIN, awake, rnd), usage.fiveHour, fiveReset, rnd);
  }
  const weekReset = now + usage.sevenDayResetsInMinutes * MIN;
  const weekStart = weekReset - WINDOW_MS.sevenDay;
  if (now - weekStart > HOUR) {
    history.sevenDay = series("sevenDay", checkTimes(weekStart + HOUR, now - MIN, awake, rnd), usage.sevenDay, weekReset, rnd);
  }

  await new FileSharedStore(SHARED_FILE).write(loginId(accessToken), { history });
  const count = (s) => (s ? `${s.runs.length} runs` : "none");
  console.log(`seed-history: session ${count(history.fiveHour)}, week ${count(history.sevenDay)}`);
}

main().catch((e) => console.log(`seed-history: skipped (${e.message})`));
