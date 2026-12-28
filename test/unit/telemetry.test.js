// Telemetry (src/telemetry.ts): what an event may hold, when one is due, when sending is allowed, and that the endpoint
// (telemetry/server.js) takes exactly what is built here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { TELEMETRY_URL, NOTICE, NOTICE_GRACE_MS, telemetryEvent, errorKind, dueEvent, telemetryAllowed, telemetryWanted, sendEvent } = require("../../out/telemetry.js");
const { createServer, validate } = require("../../telemetry/server.js");

const NOW = Date.UTC(2026, 0, 31, 23, 30);
const SNAPSHOT = { fiveHour: 87, fiveHourReset: "2026-02-01T02:00:00Z", sevenDay: 63, sevenDayReset: "2026-02-05T00:00:00Z", checkedAt: NOW };
const facts = (over = {}) => ({
  extension: "0.14.0",
  vscode: "1.125.0",
  platform: "darwin",
  arch: "arm64",
  login: "keychain",
  state: { status: "ok", snapshot: SNAPSHOT, login: "0123456789abcdef" },
  settings: { showWeekly: true, showResetTime: false, resetTimeFormat: "timeLeft", pollIntervalSeconds: 60, checkWhenUnfocused: false, refreshExpiredToken: false, clientId: "", commandLine: false, telemetry: true },
  ...over,
});
const OFF = { showWeekly: false, showResetTime: false, clockTime: false, checkWhenUnfocused: false, refreshExpiredToken: false, commandLine: false, customInterval: false };

test("an event says the system, the versions, where the login was, whether it worked and which settings are on", () => {
  assert.deepEqual(telemetryEvent("daily", facts()), {
    v: 1,
    event: "daily",
    extension: "0.14.0",
    vscode: "1.125.0",
    platform: "darwin",
    arch: "arm64",
    remote: "none",
    login: "keychain",
    status: "ok",
    settings: { ...OFF, showWeekly: true },
  });
  const settings = { showWeekly: false, showResetTime: true, resetTimeFormat: "clockTime", pollIntervalSeconds: 300, checkWhenUnfocused: true, refreshExpiredToken: true, commandLine: true };
  assert.deepEqual(telemetryEvent("daily", facts({ settings })).settings, { ...OFF, showResetTime: true, clockTime: true, checkWhenUnfocused: true, refreshExpiredToken: true, commandLine: true, customInterval: true });
  assert.equal(telemetryEvent("daily", facts({ state: { status: "loading" } })), undefined, "nothing to say before a check has finished");
});

test("no usage number, no fingerprint of the login and nothing from outside is in an event, whatever the facts hold", () => {
  const hostile = facts({
    extension: "0.14.0-/home/ana",
    vscode: "sk-ant-oat01-SECRET",
    platform: "linux; curl evil",
    arch: "ana's laptop",
    remote: "ana@build.example.com",
    login: undefined,
    state: { status: "error", error: "Could not read /home/ana/.claude/.credentials.json: sk-ant-oat01-SECRET", snapshot: SNAPSHOT, login: "0123456789abcdef" },
    settings: { showWeekly: "true", clientId: "9d1c250a-e61b", pollIntervalSeconds: "/home/ana", resetTimeFormat: { a: "ana" } },
  });
  const event = telemetryEvent("problem", hostile);
  assert.deepEqual(event, {
    v: 1,
    event: "problem",
    extension: "0.14.0",
    vscode: "0.0.0",
    platform: "other",
    arch: "other",
    remote: "other",
    login: "unsure",
    status: "error",
    error: "other",
    settings: OFF,
  });
  const sent = JSON.stringify(telemetryEvent("daily", facts()));
  assert.doesNotMatch(sent, /\b(87|63)\b|0123456789abcdef|checkedAt|fiveHour|sevenDay|clientId/);
});

test("an insiders build is its version, and every known remote is named", () => {
  assert.equal(telemetryEvent("daily", facts({ vscode: "1.126.0-insider" })).vscode, "1.126.0");
  for (const remote of ["wsl", "ssh-remote", "dev-container", "attached-container", "codespaces", "tunnel"]) {
    assert.equal(telemetryEvent("daily", facts({ remote })).remote, remote);
  }
  for (const platform of ["linux", "darwin", "win32"]) assert.equal(telemetryEvent("daily", facts({ platform })).platform, platform);
  assert.equal(telemetryEvent("daily", facts({ arch: "x64" })).arch, "x64");
});

test("an error is told by its kind, never by its text", () => {
  assert.equal(errorKind("Usage fetch failed: HTTP 500"), "http-500");
  assert.equal(errorKind("Token refresh failed: HTTP 400"), "http-400");
  assert.equal(errorKind("Request timed out"), "timeout");
  assert.equal(errorKind("Network error (ECONNREFUSED)"), "network-ECONNREFUSED");
  assert.equal(errorKind("Network error"), "network");
  assert.equal(errorKind("Network error (see /home/ana)"), "other");
  assert.equal(errorKind("Unexpected error (TypeError)"), "other");
  assert.equal(errorKind("Usage response was not what was expected"), "other");
});

test("one event a day, then one for each failure the day has not told, and a new day starts again", () => {
  const ok = facts();
  const failed = (error) => facts({ state: { status: "error", error } });
  let sent;
  const next = (f, now = NOW) => {
    const due = dueEvent(f, sent, now);
    if (due) sent = due.sent;
    return due?.event;
  };
  assert.equal(next(facts({ state: { status: "loading" } })), undefined);
  assert.equal(next(ok).event, "daily");
  assert.deepEqual(sent, { day: "2026-01-31", keys: ["daily"] });
  assert.equal(next(ok), undefined, "the same day, all is well: nothing more");

  const first = next(failed("Usage fetch failed: HTTP 500"));
  assert.deepEqual([first.event, first.status, first.error], ["problem", "error", "http-500"]);
  assert.equal(next(failed("Usage fetch failed: HTTP 500")), undefined, "told once");
  assert.equal(next(failed("Usage fetch failed: HTTP 502")).error, "http-502", "another kind is another failure");
  assert.equal(next(facts({ state: { status: "noCreds" } })).status, "noCreds");
  assert.equal(next(facts({ state: { status: "expired" } })).status, "expired");
  assert.equal(next(facts({ state: { status: "rateLimited", retryAt: NOW, rateLimitStreak: 1 } })), undefined, "a day's failures have a limit");
  assert.equal(sent.keys.length, 5);

  // Half an hour later it is the next day (UTC).
  const tomorrow = NOW + 60 * 60_000;
  const daily = next(failed("Usage fetch failed: HTTP 500"), tomorrow);
  assert.deepEqual([daily.event, daily.error], ["daily", "http-500"]);
  assert.deepEqual(sent, { day: "2026-02-01", keys: ["daily", "problem:error:http-500"] });
  assert.equal(next(failed("Usage fetch failed: HTTP 500"), tomorrow), undefined, "the day's first event told that failure already");
});

test("what was kept of earlier days is read whatever it is: storage is not trusted", () => {
  for (const kept of [undefined, null, "daily", 7, {}, { day: "2026-01-31" }, { day: 5, keys: ["daily"] }, { day: "2026-01-30", keys: ["daily"] }]) {
    assert.equal(dueEvent(facts(), kept, NOW).event.event, "daily", JSON.stringify(kept));
  }
  assert.equal(dueEvent(facts(), { day: "2026-01-31", keys: ["daily", 7, null] }, NOW), undefined);
});

test("sending needs all of it: an address, VS Code's telemetry on, the setting not off, and the notice up for ten minutes", () => {
  const yes = { url: "https://t.example/v1/event", vscodeTelemetry: true, setting: true, noticeAt: NOW - NOTICE_GRACE_MS, now: NOW };
  assert.equal(telemetryAllowed(yes), true);
  assert.equal(telemetryAllowed({ ...yes, setting: undefined }), true, "the default is on");
  assert.equal(telemetryAllowed({ ...yes, url: "" }), false, "no endpoint, nothing sent");
  assert.equal(telemetryAllowed({ ...yes, vscodeTelemetry: false }), false);
  assert.equal(telemetryAllowed({ ...yes, setting: false }), false);
  assert.equal(telemetryAllowed({ ...yes, noticeAt: undefined }), false, "never before the notice");
  assert.equal(telemetryAllowed({ ...yes, noticeAt: "yesterday" }), false);
  assert.equal(telemetryAllowed({ ...yes, noticeAt: NOW - NOTICE_GRACE_MS + 1 }), false, "nor in its first ten minutes");
  assert.equal(NOTICE_GRACE_MS, 600_000);

  assert.equal(telemetryWanted(yes), true);
  assert.equal(telemetryWanted({ ...yes, url: "" }), false, "with nothing to send there is nothing to announce");
  assert.equal(telemetryWanted({ ...yes, vscodeTelemetry: false }), false);
  assert.equal(telemetryWanted({ ...yes, setting: false }), false);
  assert.match(NOTICE, /No token, no usage numbers, nothing that identifies you/);
});

test("the endpoint takes every event built here, as it is: the two sides agree on what an event is", async (t) => {
  const lines = [];
  const server = createServer((line) => lines.push(JSON.parse(line)));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/v1/event`;

  const states = [
    { status: "ok", snapshot: SNAPSHOT },
    { status: "noCreds" },
    { status: "expired" },
    { status: "rateLimited", retryAt: NOW, rateLimitStreak: 2 },
    { status: "error", error: "Usage fetch failed: HTTP 500" },
    { status: "error", error: "Network error (ENOTFOUND)" },
    { status: "error", error: "Request timed out" },
    { status: "error", error: "anything else" },
  ];
  for (const state of states) {
    for (const login of ["keychain", "file", "none", "unsure", undefined]) {
      const event = telemetryEvent(login ? "daily" : "problem", facts({ state, login, remote: login === "file" ? "wsl" : undefined, platform: login === "none" ? "freebsd" : "win32" }));
      assert.deepEqual(validate(event), event, JSON.stringify(event));
      assert.equal(await sendEvent(url, event), true);
      const { severity, message, telemetry, ...stored } = lines.at(-1);
      assert.deepEqual(stored, event);
    }
  }
  assert.equal(lines.length, states.length * 5);
});

test("sending never throws: an endpoint that refuses, is down, redirects or does not answer is an event lost", async (t) => {
  const event = telemetryEvent("daily", facts());
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url === "/refuse") return res.writeHead(400).end();
    if (req.url === "/redirect") return res.writeHead(307, { location: "/v1/event" }).end();
    if (req.url === "/slow") return undefined; // never answers
    return res.writeHead(204).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => (server.closeAllConnections(), server.close()));
  const base = `http://127.0.0.1:${server.address().port}`;

  assert.equal(await sendEvent(`${base}/v1/event`, event), true);
  assert.equal(await sendEvent(`${base}/refuse`, event), false);
  assert.equal(await sendEvent(`${base}/redirect`, event), false);
  assert.deepEqual(seen, ["/v1/event", "/refuse", "/redirect"], "a redirect is not followed");
  assert.equal(await sendEvent(`${base}/slow`, event, fetch, 50), false);
  assert.equal(await sendEvent("http://127.0.0.1:1/v1/event", event), false);
  assert.equal(await sendEvent("not a url", event), false);

  // What goes over the wire is the event and nothing else: no cookie, no authorization.
  let request;
  await sendEvent("https://t.example/v1/event", event, async (url, init) => ((request = { url, ...init }), new Response(null, { status: 204 })));
  assert.equal(request.url, "https://t.example/v1/event");
  assert.equal(request.method, "POST");
  assert.deepEqual(request.headers, { "content-type": "application/json" });
  assert.deepEqual(JSON.parse(request.body), event);
  assert.equal(request.redirect, "error");
});

test("the module can read no login, and its address is none or the one Cloud Run endpoint", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "out", "telemetry.js"), "utf8");
  assert.deepEqual([...source.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]), []);
  // Cloud Run gives a service two addresses, <service>-<hash>-<region>.a.run.app and <service>-<number>.<region>.run.app.
  const address = /^https:\/\/claude-limits-meter-telemetry-[a-z0-9-]+(\.[a-z0-9-]+)?\.run\.app\/v1\/event$/;
  assert.match("https://claude-limits-meter-telemetry-abc123xyz-uc.a.run.app/v1/event", address);
  assert.match("https://claude-limits-meter-telemetry-123456789012.us-central1.run.app/v1/event", address);
  assert.doesNotMatch("https://claude-limits-meter-telemetry-abc.run.app.example.com/v1/event", address);
  if (TELEMETRY_URL !== "") assert.match(TELEMETRY_URL, address);
});
