// Runs inside VS Code's extension host (started by run.js). No test framework: each check is
// a named async function, and any failure makes the whole run fail. The checks run in order and
// build on each other: the extension is one live object, walked through the states Claude's API can put it in.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vscode = require("vscode");
const { TEST_ENV } = require("../../out/claude.js");
const { UsageExport, stateDir } = require("../../out/export.js");
const { FileSharedStore, loginId } = require("../../out/shared.js");
const { readLogin, removeLogin, writeLogin } = require("./common");
const { FAKE_TOKENS, usageBody } = require("./fake-api");

const manifest = require(path.resolve(__dirname, "..", "..", "package.json"));
const EXTENSION_ID = `${manifest.publisher}.${manifest.name}`;
const DEV_COLOR = "statusBarItem.warningBackground";

/** The extension's test hooks (`TestApi` in src/extension.ts), set by the second check. */
let api;

// ── the fake Claude API (fake-api.js), which lives in another process ──

const apiOrigin = () => new URL(process.env[TEST_ENV.usageUrl]).origin;

async function control(method, what, body) {
  const res = await fetch(`${apiOrigin()}/__control/${what}`, {
    method,
    body: body && JSON.stringify(body),
  });
  assert.ok(res.ok, `the fake API refused ${method} ${what}: HTTP ${res.status}`);
  return res.status === 204 ? undefined : res.json();
}

/** What the usage endpoint answers from now on. */
const answer = (status, { headers, body } = {}) => control("PUT", "script", { status, headers, body });
const requests = () => control("GET", "log");
const forgetRequests = () => control("DELETE", "log");

const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const reading = (fiveHour, sevenDay, detail = false) =>
  usageBody({ fiveHour, sevenDay, fiveHourResets: inHours(2), sevenDayResets: inHours(72), detail });

/**
 * Waits for the item to show `text` (a string, or a pattern its text matches): what arrives with no check of ours, because
 * another window wrote the shared file or a setting changed.
 */
async function itemShows(text, within = 10_000) {
  const shows = () => (text instanceof RegExp ? text.test(api.statusBar().text) : api.statusBar().text === text);
  const end = Date.now() + within;
  while (!shows() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  const message = `the item should have come to show it within ${within} ms`;
  if (text instanceof RegExp) assert.match(api.statusBar().text, text, message);
  else assert.equal(api.statusBar().text, text, message);
}

/** Runs a check on the extension and returns what its status-bar item shows. */
async function checked() {
  await api.checkNow();
  return api.statusBar();
}

function assertIn(text, expected, what) {
  assert.ok(text.includes(expected), `${what} should contain ${JSON.stringify(expected)}, but is:\n${text}`);
}

const home = () => os.homedir();

/** Waits for `ok()` to hold: for what the extension does by itself, after a setting changes or a file appears. */
async function eventually(what, ok, within = 10_000) {
  const end = Date.now() + within;
  while (!(await ok()) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  assert.ok(await ok(), `${what}: not within ${within} ms`);
}

/** The telemetry events the fake endpoint was sent since the fake's log was last forgotten. */
const telemetrySent = async () => (await requests()).filter((r) => r.endpoint === "telemetry");

/** Waits for an event to arrive (it is sent after a check, and not waited for) and returns all that did. */
async function telemetryArrives() {
  await eventually("a telemetry event", async () => (await telemetrySent()).length > 0);
  return telemetrySent();
}

/** Long enough for an event that was going to be sent to have arrived. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 500));

/**
 * Another window of this machine, played by writing the file the windows share (src/shared.ts) under the login this one
 * has: what it would have left there after a check of its own.
 */
function otherWindow() {
  const store = new FileSharedStore(api.sharedFile);
  const login = loginId(readLogin(home()).accessToken);
  return { write: (record) => store.write(login, record), read: () => store.read(login) };
}

/** The folder a program reads (src/export.ts), as a program would use it. It is inside the throwaway home (see homeEnv). */
const commandLine = () => new UsageExport(stateDir());

const checks = {
  "the extension is installed under the id the manifest promises"() {
    assert.ok(vscode.extensions.getExtension(EXTENSION_ID), `${EXTENSION_ID} not found`);
  },

  async "it activates without error, and a development build hands the test its hooks"() {
    const ext = vscode.extensions.getExtension(EXTENSION_ID);
    await ext.activate();
    assert.equal(ext.isActive, true);
    api = ext.exports;
    assert.equal(typeof api?.statusBar, "function", "a build that is not the installed extension exposes statusBar()");
    assert.equal(typeof api?.checkNow, "function", "...and checkNow()");
  },

  async "every command the manifest declares is registered"() {
    const registered = new Set(await vscode.commands.getCommands(true));
    const declared = manifest.contributes.commands.map((c) => c.command);
    assert.ok(declared.length >= 3);
    for (const id of declared) assert.ok(registered.has(id), `${id} is declared but not registered`);
  },

  "settings are contributed with safe defaults"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    assert.equal(cfg.get("pollIntervalSeconds"), 60);
    assert.equal(cfg.get("checkWhenUnfocused"), false, "a window nobody is looking at asks nothing unless asked to");
    assert.equal(cfg.get("showWeekly"), false, "the bar shows the 5-hour session alone unless asked");
    assert.equal(cfg.get("showResetTime"), false, "the bar shows the usage without its reset time unless asked");
    assert.equal(cfg.get("resetTimeFormat"), "timeLeft", "a reset is shown as the time left unless asked");
    assert.equal(cfg.get("refreshExpiredToken"), false, "refreshing a login must stay opt-in");
    assert.equal(cfg.get("clientId"), "");
    assert.equal(cfg.get("commandLine"), false, "nothing is written for other programs unless asked");
    assert.equal(cfg.get("telemetry"), true);
  },

  // ── no login yet: the throwaway HOME starts empty ──

  async "with no Claude login the item says so, marked as a development build"() {
    removeLogin(home());
    const item = await checked();
    assert.equal(item.text, "$(account) – DEV");
    assert.equal(item.backgroundColor, DEV_COLOR);
    assertIn(item.tooltip, "$(beaker) **Development build**", "the tooltip");
    assertIn(item.tooltip, "No Claude Code login found", "the tooltip");
    assert.deepEqual(await requests(), [], "without a login nothing is sent anywhere");
  },

  async "Refresh Now completes with no Claude login present"() {
    await vscode.commands.executeCommand("claudeLimitsMeter.refresh");
  },

  async "Open Credentials File completes when the file does not exist"() {
    await vscode.commands.executeCommand("claudeLimitsMeter.openCredentials");
  },

  async "Open Settings completes"() {
    await vscode.commands.executeCommand("claudeLimitsMeter.openSettings");
  },

  // ── a login, and the states the API puts the item in ──

  async "a reading shows the session on the bar and both windows in the tooltip"() {
    writeLogin(home());
    await answer(200, { body: reading(42.7, 13, true) });
    await forgetRequests();

    const item = await checked();
    assert.equal(item.text, "$(sparkle) 42% DEV");
    assertIn(item.tooltip, "| $(watch) Session | · | **42%** |", "the tooltip");
    assertIn(item.tooltip, "| $(calendar) Weekly | · | **13%** |", "the tooltip");
    assertIn(item.tooltip, "| $(calendar) Weekly Fable | · | **16%** |", "the tooltip");
    assertIn(item.tooltip, "Last checked", "the tooltip");

    const [sent, ...rest] = await requests();
    assert.deepEqual(rest, [], "one check is one request");
    assert.equal(sent.endpoint, "usage");
    assert.equal(sent.bearer, FAKE_TOKENS.access, "the login's access token is what is sent");
    assert.equal(sent.userAgent, `claude-limits-meter/${manifest.version}`);
    assert.equal(sent.beta, "oauth-2025-04-20");
  },

  async "Show Usage Charts draws the reading just taken, and asks the API for nothing"() {
    await forgetRequests();
    await vscode.commands.executeCommand("claudeLimitsMeter.showCharts");
    await eventually("the charts' page", () => api.chartsPage()?.includes("Session (5h)"));
    const page = api.chartsPage();
    assertIn(page, "<svg", "the page");
    assertIn(page, "42% at", "the page");
    assertIn(page, "Weekly (7d)", "the page");
    assertIn(page, "This week in detail", "the page");
    assertIn(page, "<span>Fable</span><span>16%</span>", "the page's model limits");
    assertIn(page, "Other models</td><td>38%</td><td>5%</td>", "the page's usage by model");
    assertIn(page, "Claude Code</td><td>80%</td><td>10%</td>", "the page's usage by product");
    assert.doesNotMatch(page, /<script/i, "the page runs no script");
    assertIn(page, "default-src 'none'", "the page's Content-Security-Policy");
    assert.deepEqual(await requests(), [], "the charts never ask for a reading");
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    await eventually("the charts' tab to close", () => api.chartsPage() === undefined);
  },

  async "Show Usage Charts in Panel draws the same charts in a view, and asks the API for nothing"() {
    await forgetRequests();
    await vscode.commands.executeCommand("claudeLimitsMeter.showChartsInPanel");
    await eventually("the charts' view", () => api.chartsViewPage()?.includes("Session (5h)"));
    const page = api.chartsViewPage();
    assertIn(page, "42% at", "the view's page");
    assertIn(page, '<svg class="narrow"', "the view's page");
    assert.doesNotMatch(page, /<h1>/, "the view's title already names it");
    assert.doesNotMatch(page, /<script/i, "the page runs no script");
    assertIn(page, "default-src 'none'", "the page's Content-Security-Policy");
    assert.equal(api.chartsPage(), undefined, "the view is not the editor tab");
    assert.deepEqual(await requests(), [], "the charts never ask for a reading");
    await vscode.commands.executeCommand("workbench.action.closePanel");
  },

  async "a 429 keeps the last reading, and Refresh Now then does not ask the API again"() {
    await answer(429, { headers: { "retry-after": "120" } });
    const item = await checked();
    assert.equal(item.text, "$(clock) 42% DEV");
    assertIn(item.tooltip, "rate limiting", "the tooltip");
    assertIn(item.tooltip, "| $(watch) Session | · | **42%** |", "the tooltip, still showing the last reading");

    await forgetRequests();
    await vscode.commands.executeCommand("claudeLimitsMeter.refresh");
    assert.deepEqual(await requests(), [], "inside the Retry-After the command must not reach the API");
    assert.equal(api.statusBar().text, "$(clock) 42% DEV");
  },

  async "a 401 reads as an expired login, with the last reading kept"() {
    await answer(401);
    const item = await checked();
    assert.equal(item.text, "$(key) 42% DEV", "the last reading, behind the expired mark");
    assertIn(item.tooltip, "Token expired", "the tooltip");
    assertIn(item.tooltip, "| $(watch) Session | · | **42%** |", "the tooltip");
  },

  async "a 500 shows an error and the status, never a response body"() {
    await answer(500, { body: { error: "boom", leaked: FAKE_TOKENS.access } });
    const item = await checked();
    assert.equal(item.text, "$(error) 42% DEV");
    assertIn(item.tooltip, "Usage fetch failed: HTTP 500", "the tooltip");
    assert.ok(!item.tooltip.includes("boom") && !item.tooltip.includes(FAKE_TOKENS.access), "the body must not be shown");
  },

  async "Report a Problem shows what would be sent: the system, the state and the log, with no token and no home folder"() {
    await vscode.commands.executeCommand("claudeLimitsMeter.reportProblem");
    const report = vscode.window.activeTextEditor.document.getText();
    try {
      assertIn(report, `- System: ${process.platform} ${process.arch}, remote: none`, "the report");
      assertIn(report, "- Claude Code login: found in the credentials file", "the report");
      assertIn(report, "- State: error: Usage fetch failed: HTTP 500", "the report");
      assertIn(report, "- Settings: showWeekly=false", "the report");
      assertIn(report, "```text\n", "the report's log");
      for (const token of Object.values(FAKE_TOKENS)) assert.ok(!report.includes(token), "a token must not be in the report");
      assert.ok(!report.includes(home()), "the home folder is written ~");
    } finally {
      await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    }
  },

  async "a redirect from the API is not followed: VS Code's own fetch never sends the token on to the host it names"() {
    // The same fake answers on `localhost`, which is another origin than the 127.0.0.1 the extension was given: a followed
    // redirect would show up as a second request carrying the token.
    const elsewhere = `${new URL(apiOrigin()).protocol}//localhost:${new URL(apiOrigin()).port}/api/oauth/usage`;
    await answer(307, { headers: { location: elsewhere }, body: { redirected: true } });
    await forgetRequests();
    const item = await checked();
    assert.equal(item.text, "$(error) 42% DEV");
    assertIn(item.tooltip, "Usage fetch failed: HTTP 307", "the tooltip names the status, as for any other refusal");
    const sent = (await requests()).filter((r) => r.endpoint === "usage");
    assert.equal(sent.length, 1, `the redirect was followed: ${sent.length} requests reached the API`);
  },

  async "it recovers when the API does"() {
    await answer(200, { body: reading(55.1, 20) });
    const item = await checked();
    assert.equal(item.text, "$(sparkle) 55% DEV");
    assertIn(item.tooltip, "| $(watch) Session | · | **55%** |", "the tooltip");
    assertIn(item.tooltip, "| $(calendar) Weekly | · | **20%** |", "the tooltip");
    assert.ok(!item.tooltip.includes("HTTP 500"), "the error is gone");
  },

  async "showWeekly adds the week to the bar text as soon as it is switched on, and removes it when off"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    // The item is re-rendered by the settings-change event, which may land just after update() resolves.
    try {
      await cfg.update("showWeekly", true, vscode.ConfigurationTarget.Workspace);
      await itemShows("$(watch) 55% · $(calendar) 20% DEV");
    } finally {
      await cfg.update("showWeekly", undefined, vscode.ConfigurationTarget.Workspace);
    }
    await itemShows("$(sparkle) 55% DEV");
  },

  async "showResetTime adds each window's reset time to the bar text, with or without the week, as the time left or the time it resets at, and removes it when off"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    // The reading's resets were "in 2h" and "in 72h" when it was taken, so a minute or so less by now.
    try {
      await cfg.update("showResetTime", true, vscode.ConfigurationTarget.Workspace);
      await itemShows(/^\$\(sparkle\) 55% \(1h 5\dm\) DEV$/);
      await cfg.update("showWeekly", true, vscode.ConfigurationTarget.Workspace);
      const both = /^\$\(watch\) 55% \(1h 5\dm\) · \$\(calendar\) 20% \(2d 23h\) DEV$/;
      await itemShows(both);
      // The time it resets at instead: today's for the session, or tomorrow's with its weekday, and a weekday for the week.
      await cfg.update("resetTimeFormat", "clockTime", vscode.ConfigurationTarget.Workspace);
      const clocks = /^\$\(watch\) 55% \(((Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?\d\d:\d\d\) · \$\(calendar\) 20% \((Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d\d:\d\d\) DEV$/;
      await itemShows(clocks);
    } finally {
      await cfg.update("resetTimeFormat", undefined, vscode.ConfigurationTarget.Workspace);
      await cfg.update("showResetTime", undefined, vscode.ConfigurationTarget.Workspace);
      await cfg.update("showWeekly", undefined, vscode.ConfigurationTarget.Workspace);
    }
    await itemShows("$(sparkle) 55% DEV");
  },

  // ── an expired login, renewed only when the user opted in ──

  async "an expired login is not renewed by default"() {
    writeLogin(home(), { expired: true });
    await forgetRequests();
    const item = await checked();
    assert.equal(item.text, "$(key) 55% DEV");
    assert.deepEqual(await requests(), [], "no token request, and the expired token is never sent");
    assert.equal(readLogin(home()).refreshToken, FAKE_TOKENS.refresh, "the login is left as it was");
  },

  async "a workspace cannot switch renewal on: its .vscode/settings.json is ignored for the two settings that rewrite the login"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    await cfg.update("clientId", "11111111-1111-1111-1111-111111111111", vscode.ConfigurationTarget.Workspace);
    await cfg.update("refreshExpiredToken", true, vscode.ConfigurationTarget.Workspace);
    try {
      // (a WorkspaceConfiguration is a snapshot: read it again to see what update() wrote)
      const seen = vscode.workspace.getConfiguration("claudeLimitsMeter");
      assert.equal(seen.get("refreshExpiredToken"), true, "VS Code itself does report the workspace value");
      assert.equal(seen.inspect("refreshExpiredToken").workspaceValue, true, "and says it came from the workspace");
      writeLogin(home(), { expired: true });
      await forgetRequests();
      const item = await checked();
      assert.equal(item.text, "$(key) 55% DEV", "the login is still reported as expired");
      assert.deepEqual(await requests(), [], "no token request: the refresh token stayed where it was");
      assert.equal(readLogin(home()).refreshToken, FAKE_TOKENS.refresh, "the login is left as it was");
    } finally {
      await cfg.update("refreshExpiredToken", undefined, vscode.ConfigurationTarget.Workspace);
      await cfg.update("clientId", undefined, vscode.ConfigurationTarget.Workspace);
    }
  },

  async "with renewal switched on in the User settings, the login is renewed, written back and used"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    await cfg.update("clientId", "00000000-0000-0000-0000-000000000000", vscode.ConfigurationTarget.Global);
    await cfg.update("refreshExpiredToken", true, vscode.ConfigurationTarget.Global);
    try {
      await forgetRequests();
      const item = await checked();
      assert.equal(item.text, "$(sparkle) 55% DEV");

      const sent = await requests();
      assert.deepEqual(
        sent.map((r) => r.endpoint),
        ["token", "usage"],
        "one renewal, then the usage request",
      );
      assert.equal(sent[0].grantType, "refresh_token");
      assert.equal(sent[0].refreshToken, FAKE_TOKENS.refresh);
      assert.equal(sent[0].clientId, "00000000-0000-0000-0000-000000000000");
      assert.equal(sent[1].bearer, FAKE_TOKENS.renewedAccess, "the renewed token is the one used");

      const saved = readLogin(home());
      assert.equal(saved.accessToken, FAKE_TOKENS.renewedAccess, "the renewed login is written back for Claude Code");
      assert.equal(saved.refreshToken, FAKE_TOKENS.renewedRefresh);
      assert.ok(saved.expiresAt > Date.now() + 30 * 60_000);
    } finally {
      await cfg.update("refreshExpiredToken", undefined, vscode.ConfigurationTarget.Global);
      await cfg.update("clientId", undefined, vscode.ConfigurationTarget.Global);
    }
  },

  // ── another window of the same machine: it shares what it finds out through a file ──

  async "another window's 429 is waited out: nothing is sent, and the item says so with the reading it has"() {
    writeLogin(home());
    await answer(200, { body: reading(61.2, 24) });
    await checked(); // a reading of our own, to show while we wait
    assert.equal(api.statusBar().text, "$(sparkle) 61% DEV");

    // Play the other window: it has just been told to wait two minutes by the API.
    await otherWindow().write({ rateLimit: { retryAt: Date.now() + 120_000, streak: 1 } });

    await forgetRequests();
    await api.checkNow({ keepShared: true });
    assert.deepEqual(await requests(), [], "the other window's wait holds for this one too");
    const item = api.statusBar();
    assert.equal(item.text, "$(clock) 61% DEV");
    assertIn(item.tooltip, "rate limiting", "the tooltip");
    assertIn(item.tooltip, "| $(watch) Session | · | **61%** |", "the tooltip, still showing the last reading");

    await vscode.commands.executeCommand("claudeLimitsMeter.refresh");
    assert.deepEqual(await requests(), [], "Refresh Now does not get round it either");
  },

  async "a reading another window has just taken is shown without asking the API"() {
    await otherWindow().write({
      snapshot: { fiveHour: 77, sevenDay: 33, fiveHourReset: inHours(1), sevenDayReset: inHours(48), checkedAt: Date.now() },
    });
    await forgetRequests();
    await api.checkNow({ keepShared: true });
    assert.deepEqual(await requests(), [], "no request for a reading that is seconds old");
    const item = api.statusBar();
    assert.equal(item.text, "$(sparkle) 77% DEV");
    assertIn(item.tooltip, "| $(watch) Session | · | **77%** |", "the tooltip");
    assertIn(item.tooltip, "| $(calendar) Weekly | · | **33%** |", "the tooltip");
  },

  async "a reading that is old by now is not reused: the API is asked, and the answer is told to the other windows"() {
    await otherWindow().write({ snapshot: { fiveHour: 77, sevenDay: 33, checkedAt: Date.now() - 10 * 60_000 } });
    await answer(200, { body: reading(80, 40) });
    await forgetRequests();
    await api.checkNow({ keepShared: true });
    assert.equal((await requests()).length, 1);
    assert.equal(api.statusBar().text, "$(sparkle) 80% DEV");
    assert.equal((await otherWindow().read()).snapshot.fiveHour, 80, "the file now holds this window's reading");
  },

  async "a login that is not this one is not believed: another account's 429 does not stop this one"() {
    const store = new FileSharedStore(api.sharedFile);
    await store.write(loginId("another-accounts-token"), { rateLimit: { retryAt: Date.now() + 600_000, streak: 5 } });
    await answer(200, { body: reading(10, 5) });
    await forgetRequests();
    await api.checkNow({ keepShared: true });
    assert.equal((await requests()).length, 1);
    assert.equal(api.statusBar().text, "$(sparkle) 10% DEV");
  },

  async "the text turns yellow from 90% in either window, and goes back when the usage falls"() {
    const yellow = "terminal.ansiYellow";
    await answer(200, { body: reading(42, 18) });
    assert.equal((await checked()).color, undefined, "below 90% the text keeps the status bar's own colour");

    await answer(200, { body: reading(90, 10) });
    let item = await checked();
    assert.equal(item.text, "$(sparkle) 90% DEV");
    assert.equal(item.color, yellow, "the 5-hour session at 90%");

    await answer(200, { body: reading(10, 93) });
    item = await checked();
    assert.equal(item.text, "$(sparkle) 10% DEV", "the week is not in the text (showWeekly is off)...");
    assert.equal(item.color, yellow, "...and still turns it yellow");

    await answer(200, { body: reading(89.9, 89.9) });
    assert.equal((await checked()).color, undefined, "89.9 is shown as 89%, so it is not yellow");
  },

  async "a reading another window takes appears here by itself: no check, no request"() {
    await answer(200, { body: reading(20, 10) });
    await checked();
    assert.equal(api.statusBar().text, "$(sparkle) 20% DEV");

    await forgetRequests();
    await otherWindow().write({
      snapshot: { fiveHour: 88, sevenDay: 44, fiveHourReset: inHours(1), sevenDayReset: inHours(48), checkedAt: Date.now() },
    });
    await itemShows("$(sparkle) 88% DEV");
    assertIn(api.statusBar().tooltip, "| $(watch) Session | · | **88%** |", "the tooltip");
    assertIn(api.statusBar().tooltip, "| $(calendar) Weekly | · | **44%** |", "the tooltip");
    assert.deepEqual(await requests(), [], "following the other window asks nothing");
  },

  async "another window's 429 appears here by itself, with the reading we have"() {
    await forgetRequests();
    await otherWindow().write({ rateLimit: { retryAt: Date.now() + 120_000, streak: 1 } });
    await itemShows("$(clock) 88% DEV");
    assertIn(api.statusBar().tooltip, "rate limiting", "the tooltip");
    assert.deepEqual(await requests(), [], "nothing is sent");
  },

  async "a reading another window takes after its 429 ends the wait here too"() {
    await otherWindow().write({ snapshot: { fiveHour: 30, sevenDay: 15, checkedAt: Date.now() } });
    await itemShows("$(sparkle) 30% DEV");
    assert.deepEqual(await requests(), []);
  },

  // ── the command line: a folder other programs read, and ask through, once the user switched it on ──

  async "the command line is off by default: no folder for other programs exists"() {
    const { dir } = commandLine();
    const inside = path.relative(home(), dir);
    assert.ok(inside && !inside.startsWith("..") && !path.isAbsolute(inside), `${dir} must be inside the throwaway home`);
    assert.equal(fs.existsSync(dir), false);
  },

  async "a workspace cannot switch the command line on: its .vscode/settings.json is ignored for it"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    await cfg.update("commandLine", true, vscode.ConfigurationTarget.Workspace);
    try {
      assert.equal(vscode.workspace.getConfiguration("claudeLimitsMeter").get("commandLine"), true, "the workspace does set it");
      await checked();
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(fs.existsSync(commandLine().dir), false, "and nothing came of it");
    } finally {
      await cfg.update("commandLine", undefined, vscode.ConfigurationTarget.Workspace);
    }
  },

  async "switched on in the User settings, the reading on the bar is in the usage file, beside a launcher for this build's command"() {
    await answer(200, { body: reading(30, 15) });
    await checked();
    const files = commandLine();
    await vscode.workspace.getConfiguration("claudeLimitsMeter").update("commandLine", true, vscode.ConfigurationTarget.Global);
    await eventually("the usage file", async () => (await files.read()) !== undefined);
    const usage = await files.read();
    assert.equal(usage.fiveHour.percent, 30);
    assert.equal(usage.sevenDay.percent, 15);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(files.usageFile, "utf8"))).sort(), ["checkedAt", "fiveHour", "sevenDay", "v"]);

    const cli = path.resolve(__dirname, "..", "..", "out", "cli.js");
    assertIn(fs.readFileSync(files.launcherFile, "utf8"), `const cli = ${JSON.stringify(cli)};`, "the launcher");
    assert.ok(fs.existsSync(cli), "and the command it runs is in the build");
  },

  async "every check writes its reading to the usage file"() {
    await answer(200, { body: reading(41, 16) });
    await checked();
    assert.equal((await commandLine().read()).fiveHour.percent, 41);
  },

  // Windows does not replace a file while any program has it open, a reader included (`renameOver` in src/util.ts): the
  // reading has to get there all the same, once the program lets go.
  async "a reading taken while a program is reading the usage file reaches the file all the same"() {
    const files = commandLine();
    await answer(200, { body: reading(42, 16) });
    const reader = await fs.promises.open(files.usageFile, "r");
    const letGo = setTimeout(() => void reader.close(), 100);
    try {
      await checked();
    } finally {
      clearTimeout(letGo);
      await reader.close().catch(() => {});
    }
    assert.equal((await files.read()).fiveHour.percent, 42);
  },

  async "a program's request is answered with one request to Claude, though nobody touched the window"() {
    const files = commandLine();
    await answer(200, { body: reading(55, 22) });
    fs.rmSync(api.sharedFile, { force: true }); // no other window has a reading to reuse
    api.ageLastCheck(61_000); // a request is answered a minute after the last check at the earliest
    await forgetRequests();
    assert.equal(await files.request(), true);
    await eventually("the new reading", async () => (await files.read())?.fiveHour.percent === 55);
    assert.equal((await requests()).length, 1);
    assert.equal(fs.existsSync(files.requestFile), false, "the request was taken");
    await itemShows("$(sparkle) 55% DEV");
  },

  async "a second request within the minute is not answered, and left for a window that may: a program cannot make the extension ask more often"() {
    const files = commandLine();
    await answer(200, { body: reading(99, 99) });
    await forgetRequests();
    assert.equal(await files.request(), true);
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual(await requests(), [], "nothing was sent");
    assert.equal(fs.existsSync(files.requestFile), true, "the request is still there for another window to take");
    assert.equal((await files.read()).fiveHour.percent, 55, "and the usage file keeps the reading it had");
    await files.cancelRequest();
  },

  async "with no login the usage file goes, and comes back with the next reading"() {
    const files = commandLine();
    removeLogin(home());
    await checked();
    assert.equal(await files.read(), undefined, "a reading for a login that is gone is not left for a program to act on");
    writeLogin(home());
    await answer(200, { body: reading(12, 6) });
    await checked();
    assert.equal((await files.read()).fiveHour.percent, 12);
  },

  async "switched off while another running window has it on, the folder stays for that window, and this one's mark goes"() {
    const files = commandLine();
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    // This suite runs in the extension's own process; its parent, VS Code, plays the window of another profile.
    const own = path.join(files.holdersDir, String(process.pid));
    const other = path.join(files.holdersDir, String(process.ppid));
    assert.ok(fs.existsSync(own), "a window with the setting on leaves its mark");
    fs.writeFileSync(other, "");
    try {
      await cfg.update("commandLine", undefined, vscode.ConfigurationTarget.Global);
      await eventually("this window's mark to go", () => !fs.existsSync(own));
      assert.ok(fs.existsSync(files.launcherFile), "the other window's command still runs");
      assert.ok(fs.existsSync(other));
    } finally {
      fs.rmSync(other, { force: true });
    }
    await cfg.update("commandLine", true, vscode.ConfigurationTarget.Global);
    await eventually("the mark to come back", () => fs.existsSync(own));
  },

  async "switched off again, the folder is removed"() {
    const { dir } = commandLine();
    await vscode.workspace.getConfiguration("claudeLimitsMeter").update("commandLine", undefined, vscode.ConfigurationTarget.Global);
    await eventually("the folder to go", () => !fs.existsSync(dir));
    await checked();
    assert.equal(fs.existsSync(dir), false, "and a check does not bring it back");
  },

  // ── telemetry: last, since from here on a failing state would send an event of its own ──

  async "the notice went up when the window opened, and in its first ten minutes nothing is sent"() {
    await answer(200, { body: reading(30, 10) });
    await forgetRequests();
    await checked();
    await settled();
    assert.deepEqual(await telemetrySent(), []);
  },

  async "ten minutes after the notice, the day's event goes: the system and whether it worked, and nothing of the login or the usage"() {
    await api.ageTelemetryNotice(11 * 60_000);
    await forgetRequests();
    await checked();
    const [sent, ...more] = await telemetryArrives();
    assert.deepEqual(more, [], "one event");
    assert.equal(sent.answered, 204, "the endpoint's own rule takes it");
    const event = JSON.parse(sent.body);
    assert.deepEqual(
      { event: event.event, platform: event.platform, login: event.login, status: event.status, extension: event.extension },
      { event: "daily", platform: process.platform, login: "file", status: "ok", extension: vscode.extensions.getExtension(EXTENSION_ID).packageJSON.version },
    );
    assert.deepEqual(Object.keys(event).sort(), ["arch", "event", "extension", "login", "platform", "remote", "settings", "status", "v", "vscode"]);
    for (const token of Object.values(FAKE_TOKENS)) assert.ok(!sent.body.includes(token), "a token must not be in an event");
    assert.ok(!sent.headers.includes("authorization") && !sent.headers.includes("cookie"), "nothing that says who sends it");
    assertIn(api.logLines().join("\n"), `Telemetry sent: ${sent.body}`, "the log, which shows what went");
  },

  async "the same day, another good check sends nothing more, and a failure is told once"() {
    await forgetRequests();
    await checked();
    await settled();
    assert.deepEqual(await telemetrySent(), []);

    await answer(500, { body: { error: "boom" } });
    await checked();
    const [problem] = await telemetryArrives();
    assert.deepEqual([JSON.parse(problem.body).event, JSON.parse(problem.body).error], ["problem", "http-500"]);
    await forgetRequests();
    await checked();
    await settled();
    assert.deepEqual(await telemetrySent(), [], "the same failure is not told twice");
  },

  async "switched off in the User settings, nothing is sent, whatever fails next"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    await cfg.update("telemetry", false, vscode.ConfigurationTarget.Global);
    try {
      await forgetRequests();
      await answer(502, { body: {} });
      await checked();
      await settled();
      assert.deepEqual(await telemetrySent(), []);
    } finally {
      await cfg.update("telemetry", undefined, vscode.ConfigurationTarget.Global);
      await answer(200, { body: reading(30, 10) });
    }
  },

  async "changing the poll interval is accepted"() {
    const cfg = vscode.workspace.getConfiguration("claudeLimitsMeter");
    await cfg.update("pollIntervalSeconds", 30, vscode.ConfigurationTarget.Workspace);
    assert.equal(vscode.workspace.getConfiguration("claudeLimitsMeter").get("pollIntervalSeconds"), 30);
  },
};

/**
 * What the extension wrote to its Output channel from `since` (epoch ms) on, as lines to print under a failed check. A run
 * in CI leaves no channel to open afterwards, and what the extension said while the check ran is often the whole answer.
 */
function logSince(since) {
  const lines = (api?.logLines?.() ?? []).filter((line) => Date.parse(line.slice(0, line.indexOf(" "))) >= since);
  if (!lines.length) return "       the extension logged nothing meanwhile";
  return ["       the extension's log meanwhile:", ...lines.map((line) => `         ${line}`)].join("\n");
}

/**
 * The renames the system refused in this process, which is the extension's too: every file the extension replaces whole
 * ends in one (`renameOver` in src/util.ts). Windows refuses it while any program has the file open, this suite reading
 * the usage file included, and the extension has to get past that by itself. Neither a check nor a failure: it is printed
 * under the check it happened in, so that a run says when it met one.
 */
const refused = [];
function watchRenames() {
  const rename = fs.promises.rename;
  fs.promises.rename = (from, to) =>
    rename(from, to).catch((e) => {
      refused.push({ at: Date.now(), file: path.basename(String(to)), code: e?.code });
      throw e;
    });
}

function refusedSince(since) {
  const counts = new Map();
  for (const r of refused.filter((r) => r.at >= since)) {
    const what = `${r.file} ${r.code}`;
    counts.set(what, (counts.get(what) ?? 0) + 1);
  }
  if (!counts.size) return "";
  const list = [...counts].map(([what, times]) => (times > 1 ? `${what} x${times}` : what)).join(", ");
  return `\n       renames the system refused meanwhile: ${list}`;
}

async function run() {
  watchRenames();
  let failed = 0;
  for (const [name, check] of Object.entries(checks)) {
    const began = Date.now();
    try {
      await check();
      console.log(`  ok   ${name}${refusedSince(began)}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL ${name}\n       ${err && err.message}\n${logSince(began)}${refusedSince(began)}`);
    }
  }
  if (failed) throw new Error(`${failed} of ${Object.keys(checks).length} integration checks failed`);
}

module.exports = { run };
