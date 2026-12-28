// The problem report (src/report.ts): what it says, and what it must never carry.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { problemReport, scrub, reportNotice, ISSUES_URL, OPEN_ISSUE } = require("../../out/report.js");

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const SNAPSHOT = { fiveHour: 87, fiveHourReset: "2026-01-01T14:00:00Z", sevenDay: 63, sevenDayReset: "2026-01-05T00:00:00Z", checkedAt: NOW - 120_000 };
const input = (over = {}) => ({
  extension: "0.14.0",
  vscode: "1.125.0",
  platform: "darwin",
  arch: "arm64",
  login: "keychain",
  state: { status: "ok", snapshot: SNAPSHOT },
  settings: { pollIntervalSeconds: 60, showWeekly: true, resetTimeFormat: "clockTime", clientId: "" },
  log: ["2026-01-01T11:58:00.000Z Usage 87% / 63%"],
  home: "/Users/ana",
  now: NOW,
  ...over,
});

test("the report says what somebody helping needs: versions, the system, where the login was, the state and the settings", () => {
  const report = problemReport(input());
  for (const line of [
    "- Extension: 0.14.0",
    "- VS Code: 1.125.0",
    "- System: darwin arm64, remote: none",
    "- Claude Code login: found in the macOS Keychain",
    "- State: ok",
    "- Last reading: 2m ago",
    "- Settings: pollIntervalSeconds=60, showWeekly=true, resetTimeFormat=clockTime, clientId=(empty)",
  ]) {
    assert.ok(report.split("\n").includes(line), `${line}\n\n${report}`);
  }
  assert.match(report, /<details><summary>Log, last 1 lines<\/summary>\n\n```text\n2026-01-01T11:58:00\.000Z Usage 87% \/ 63%\n```\n\n<\/details>/);
});

test("each state is named, and where the login was looked for", () => {
  const line = (over, start) => problemReport(input(over)).split("\n").find((l) => l.startsWith(start));
  const state = (s) => line({ state: s }, "- State: ");
  assert.equal(state({ status: "loading" }), "- State: no check has finished yet");
  assert.equal(state({ status: "noCreds" }), "- State: no Claude Code login");
  assert.equal(state({ status: "expired" }), "- State: the login's token has expired");
  assert.equal(state({ status: "rateLimited", retryAt: NOW + 1000, rateLimitStreak: 3 }), "- State: rate limited by Claude (429), 3 in a row");
  assert.equal(state({ status: "error", error: "Usage fetch failed: HTTP 500" }), "- State: error: Usage fetch failed: HTTP 500");
  assert.equal(line({ state: { status: "noCreds" } }, "- Last reading: "), "- Last reading: none");

  const login = (l) => line({ login: l }, "- Claude Code login: ");
  assert.equal(login("file"), "- Claude Code login: found in the credentials file");
  assert.equal(login("none"), "- Claude Code login: none found");
  assert.match(login("unsure"), /none found, but the Keychain did not answer or the credentials file could not be read$/);
  assert.equal(login(undefined), "- Claude Code login: not looked for yet");
});

test("the remote is a name VS Code gives, or nothing that could be anything else", () => {
  const system = (remote) => problemReport(input({ remote })).split("\n").find((l) => l.startsWith("- System: "));
  assert.equal(system("wsl"), "- System: darwin arm64, remote: wsl");
  assert.equal(system("ssh-remote"), "- System: darwin arm64, remote: ssh-remote");
  assert.equal(system("a host | with `marks`"), "- System: darwin arm64, remote: other");
});

test("a setting that is free text is only said to be set or not: a client id, or anything hand-edited, is not quoted", () => {
  const settings = (s) => problemReport(input({ settings: s })).split("\n").find((l) => l.startsWith("- Settings: "));
  assert.equal(settings({ clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e" }), "- Settings: clientId=(set)");
  assert.equal(settings({ resetTimeFormat: "time left](command:x)" }), "- Settings: resetTimeFormat=(set)");
  assert.equal(settings({ pollIntervalSeconds: { a: 1 }, showWeekly: null }), "- Settings: pollIntervalSeconds=(other), showWeekly=(other)");
});

test("the report has no usage numbers, and the home folder, which names the user, is written ~", () => {
  const report = problemReport(
    input({
      log: ["2026-01-01T11:58:00.000Z Command line switched on: /Users/ana/Library/Application Support/claude-limits-meter/claude-limits.cjs"],
      state: { status: "error", error: "Could not read /Users/ana/.claude/.credentials.json", snapshot: SNAPSHOT },
    }),
  );
  assert.ok(!report.includes("ana"), report);
  assert.match(report, /Command line switched on: ~\/Library\/Application Support/);
  assert.match(report, /- State: error: Could not read ~\/\.claude\/\.credentials\.json/);
  assert.ok(!/\b(87|63)\b/.test(report.replace(/```text[\s\S]*```/, "")), "the reading's numbers are not in the summary");
});

test("scrub: a Windows home whatever its case, no home at all, a key, a fence and a line without end", () => {
  assert.equal(scrub("Could not write c:\\users\\Ana\\AppData\\Local\\x", "C:\\Users\\Ana"), "Could not write ~\\AppData\\Local\\x");
  assert.equal(scrub("Could not write /state/x", "/"), "Could not write /state/x", "a root for a home is in every path");
  assert.equal(scrub("Authorization: Bearer sk-ant-oat01-AbC_d-9 was sent", "/home/ana"), "Authorization: Bearer [redacted] was sent");
  assert.equal(scrub("a ``` b ````` c", "/home/ana"), "a ''' b ''' c", "a line cannot close the report's fence");
  assert.equal(scrub("x".repeat(1000), "/home/ana").length, 300);
});

test("only the last lines of the log go in", () => {
  const log = Array.from({ length: 200 }, (_, i) => `line ${i}`);
  const report = problemReport(input({ log }));
  assert.match(report, /Log, last 60 lines/);
  assert.ok(report.includes("\nline 140\n") && report.includes("\nline 199\n") && !report.includes("\nline 139\n"));
});

test("the notice says the report holds no token, and that it was copied only when it was", () => {
  assert.equal(reportNotice(true), "The report is copied to the clipboard. It holds no token: read it, then paste it into a new issue.");
  assert.equal(reportNotice(false), "It holds no token: read it, then paste it into a new issue.");
  assert.equal(OPEN_ISSUE, "Open a GitHub Issue");
});

test("the report goes nowhere by itself: a fixed address for the browser, and a module that can read no login and open no connection", () => {
  assert.equal(ISSUES_URL, "https://github.com/albertobaraza/claude-limits-meter/issues/new");
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "out", "report.js"), "utf8");
  assert.deepEqual([...source.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]), ["./format"]);
  assert.doesNotMatch(source, /fetch\(|https?\.request/);
});
