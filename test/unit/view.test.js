// What each state looks like (src/view.ts): status-bar text, tooltip Markdown and the click menu.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  statusView,
  menuEntries,
  devView,
  noCredentialsFile,
  escapeMarkdown,
  SETTINGS,
  WARN_PCT,
  USAGE_PAGE_URL,
  SESSION_ICON,
  WEEK_ICON,
} = require("../../out/view.js");
const { resetClock } = require("../../out/format.js");

const NOW = Date.parse("2026-01-01T00:00:00Z");
const COMMANDS = { refresh: "ext.refresh", openSettings: "ext.openSettings" };
const SNAPSHOT = {
  fiveHour: 42.9,
  fiveHourReset: "2026-01-01T02:13:00+00:00",
  sevenDay: 18,
  sevenDayReset: "2026-01-05T02:00:00+00:00",
  checkedAt: new Date(2026, 0, 1, 14, 32).getTime(), // local time, so "14:32" in any time zone
};
const view = (state) => statusView(state, COMMANDS, NOW);
// SNAPSHOT's resets as the local clock shows them, which depends on the time zone the tests run in ("Thu 02:13" in UTC).
const SESSION_AT = resetClock(SNAPSHOT.fiveHourReset, NOW);
const WEEK_AT = resetClock(SNAPSHOT.sevenDayReset, NOW);

test("every state links to the refresh and settings commands, and only those: the other actions are in the click menu", () => {
  for (const status of ["loading", "ok", "noCreds", "expired", "rateLimited", "error"]) {
    const { markdown } = view({ status, snapshot: SNAPSHOT, error: "x" });
    assert.match(markdown, /\[Refresh Now\]\(command:ext\.refresh\)/, status);
    assert.match(markdown, /\[Settings\]\(command:ext\.openSettings\)/, status);
    assert.deepEqual(markdown.match(/\]\(command:[^)]*\)/g), ["](command:ext.refresh)", "](command:ext.openSettings)"], status);
    assert.doesNotMatch(markdown, /Open Usage in Browser|Open Credentials File/, status);
  }
});

test("ok shows the 5-hour percentage, truncated, in the status bar", () => {
  assert.equal(view({ status: "ok", snapshot: SNAPSHOT }).text, "$(sparkle) 42%");
});

test("showWeekly puts the 7-day week next to the 5-hour session in the status-bar text, its icons in place of the sparkle", () => {
  const both = (state) => statusView(state, COMMANDS, NOW, { showWeekly: true });
  assert.equal(both({ status: "ok", snapshot: SNAPSHOT }).text, "$(watch) 42% · $(calendar) 18%");
  // The rate limit's clock is not the sparkle: it says the reading is held back, so it stays in front of the icons.
  assert.equal(both({ status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + 1000 }).text, "$(clock) $(watch) 42% · $(calendar) 18%");
  assert.equal(both({ status: "rateLimited", retryAt: NOW + 1000 }).text, "$(clock) $(watch) – · $(calendar) –", "no reading yet");
  // Every other state keeps the same layout, with its own mark in front and a placeholder for a number it does not have.
  assert.equal(both({ status: "loading" }).text, "$(watch) … · $(calendar) …");
  assert.equal(both({ status: "noCreds" }).text, "$(account) $(watch) – · $(calendar) –");
  assert.equal(both({ status: "expired", snapshot: SNAPSHOT }).text, "$(key) $(watch) 42% · $(calendar) 18%");
  assert.equal(both({ status: "expired" }).text, "$(key) $(watch) – · $(calendar) –");
  assert.equal(both({ status: "error", error: "x", snapshot: SNAPSHOT }).text, "$(error) $(watch) 42% · $(calendar) 18%");
  assert.equal(both({ status: "error", error: "x" }).text, "$(error) $(watch) – · $(calendar) –");
  // Off is the default, whether the option is left out, empty or false, and the hover is the same either way.
  assert.equal(statusView({ status: "ok", snapshot: SNAPSHOT }, COMMANDS, NOW, {}).text, "$(sparkle) 42%");
  assert.equal(statusView({ status: "ok", snapshot: SNAPSHOT }, COMMANDS, NOW, { showWeekly: false }).text, "$(sparkle) 42%");
  assert.equal(both({ status: "ok", snapshot: SNAPSHOT }).markdown, view({ status: "ok", snapshot: SNAPSHOT }).markdown);
});

test("showResetTime puts the time until each shown window resets after its usage, alone or with showWeekly", () => {
  const ok = { status: "ok", snapshot: SNAPSHOT };
  const text = (state, options, now = NOW) => statusView(state, COMMANDS, now, options).text;
  assert.equal(text(ok, { showResetTime: true }), "$(sparkle) 42% (2h 13m)");
  assert.equal(text(ok, { showResetTime: true, showWeekly: true }), "$(watch) 42% (2h 13m) · $(calendar) 18% (4d 2h)");
  assert.equal(text(ok, { showResetTime: false, showWeekly: true }), "$(watch) 42% · $(calendar) 18%", "the week alone");
  assert.equal(text(ok, { showResetTime: false }), "$(sparkle) 42%");
  // It counts down with the clock it is given (the extension re-renders once a minute), until the reset takes the number with it.
  assert.equal(text(ok, { showResetTime: true }, NOW + 2 * 60 * 60_000), "$(sparkle) 42% (13m)");
  assert.equal(text(ok, { showResetTime: true }, NOW + 3 * 60 * 60_000), "$(sparkle) –");
  // A rate limit still shows the last reading, with its reset time.
  const limited = { status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + 1000 };
  assert.equal(text(limited, { showResetTime: true, showWeekly: true }), "$(clock) $(watch) 42% (2h 13m) · $(calendar) 18% (4d 2h)");
  assert.equal(text({ status: "rateLimited", retryAt: NOW + 1000 }, { showResetTime: true }), "$(clock) –", "no reading yet");
  // A reset time missing or unreadable is left out of the bar (the hover says "?"), and so is a missing reading's.
  const noReset = { status: "ok", snapshot: { ...SNAPSHOT, fiveHourReset: null, sevenDayReset: "not a date" } };
  assert.equal(text(noReset, { showResetTime: true, showWeekly: true }), "$(watch) 42% · $(calendar) 18%");
  assert.equal(text({ status: "ok", snapshot: { ...SNAPSHOT, fiveHourReset: undefined } }, { showResetTime: true }), "$(sparkle) 42%");
  // Every state keeps the layout: a reading held over from before with its reset times, and no reset time beside a placeholder.
  const full = { showResetTime: true, showWeekly: true };
  assert.equal(text({ status: "error", error: "x", snapshot: SNAPSHOT }, full), "$(error) $(watch) 42% (2h 13m) · $(calendar) 18% (4d 2h)");
  assert.equal(text({ status: "expired" }, full), "$(key) $(watch) – · $(calendar) –");
  assert.equal(text({ status: "noCreds" }, full), "$(account) $(watch) – · $(calendar) –");
  assert.equal(text({ status: "loading" }, full), "$(watch) … · $(calendar) …");
  assert.equal(statusView(ok, COMMANDS, NOW, { showResetTime: true }).markdown, view(ok).markdown);
  assert.equal(statusView(ok, COMMANDS, NOW, { showResetTime: true }).warn, view(ok).warn);
});

test("resetTimeFormat clockTime shows the time each window resets at instead of the time left, and only in the text and the label", () => {
  const now = new Date(2026, 0, 1, 10, 0).getTime(); // local times, so the test holds in any time zone
  const local = {
    ...SNAPSHOT,
    fiveHourReset: new Date(2026, 0, 1, 12, 13).toISOString(),
    sevenDayReset: new Date(2026, 0, 5, 3, 0).toISOString(),
  };
  const ok = { status: "ok", snapshot: local };
  const show = (state, options, at = now) => statusView(state, COMMANDS, at, options);
  const clock = { showResetTime: true, resetTimeFormat: "clockTime" };
  assert.equal(show(ok, clock).text, "$(sparkle) 42% (12:13)");
  assert.equal(show(ok, { ...clock, showWeekly: true }).text, "$(watch) 42% (12:13) · $(calendar) 18% (Mon 03:00)");
  assert.equal(show(ok, { ...clock, showWeekly: true }, new Date(2026, 0, 1, 12, 13).getTime()).text, "$(watch) – · $(calendar) 18% (Mon 03:00)");
  const limited = { status: "rateLimited", snapshot: local, retryAt: now + 1000 };
  assert.equal(show(limited, clock).text, "$(clock) 42% (12:13)");
  // Not one or the other but nothing: the format alone shows no reset, and the time left is the default and any stray value.
  assert.equal(show(ok, { resetTimeFormat: "clockTime" }).text, "$(sparkle) 42%");
  for (const resetTimeFormat of [undefined, "timeLeft", "something else"]) {
    assert.equal(show(ok, { showResetTime: true, resetTimeFormat }).text, "$(sparkle) 42% (2h 13m)", String(resetTimeFormat));
  }
  const noReset = { status: "ok", snapshot: { ...local, fiveHourReset: null, sevenDayReset: "not a date" } };
  assert.equal(show(noReset, { ...clock, showWeekly: true }).text, "$(watch) 42% · $(calendar) 18%");
  // A screen reader hears the same format; the hover and the menu show both, whichever the format.
  assert.equal(show(ok, clock).accessibility, "Claude usage: session 42%, resets at 12:13; week 18%, resets at Mon 03:00");
  assert.equal(show(ok, { resetTimeFormat: "clockTime" }).accessibility, "Claude usage: session 42%, resets at 12:13; week 18%, resets at Mon 03:00");
  assert.equal(
    show(noReset, clock).accessibility,
    "Claude usage: session 42%, reset time unknown; week 18%, reset time unknown",
  );
  assert.equal(show(ok, clock, new Date(2026, 0, 1, 13, 0).getTime()).accessibility, "Claude usage: session 42%, resets now; week 18%, resets at Mon 03:00");
  assert.equal(show(ok, clock).markdown, show(ok, {}).markdown);
  assert.match(show(ok, clock).markdown, /\| 2h 13m \| · \| 12:13 \|/);
  assert.match(show(ok, clock).markdown, /\| 3d 17h \| · \| Mon 03:00 \|/);
  const [session, week] = menuEntries(ok, now);
  assert.equal(session.description, "▰▰▰▰▱▱▱▱▱▱ 42%   ⏱ 2h 13m · 12:13");
  assert.equal(week.description, "▰▰▱▱▱▱▱▱▱▱ 18%   ⏱ 3d 17h · Mon 03:00");
  // A reset that has passed or is unknown has no time to give: the menu says "now" or "?" alone.
  const [passed] = menuEntries(ok, new Date(2026, 0, 1, 13, 0).getTime());
  assert.equal(passed.description, "▰▰▰▰▱▱▱▱▱▱ 42%   ⏱ now");
  assert.equal(menuEntries(noReset, now)[1].description, "▰▰▱▱▱▱▱▱▱▱ 18%   ⏱ ?");
});

test("the two windows are marked by codicons, not by \"5h\" and \"7d\", and never by the rate limit's clock", () => {
  assert.equal(SESSION_ICON, "$(watch)");
  assert.equal(WEEK_ICON, "$(calendar)");
  assert.notEqual(SESSION_ICON, "$(clock)");
  assert.notEqual(WEEK_ICON, "$(clock)");
  const ok = { status: "ok", snapshot: SNAPSHOT };
  const { markdown } = view(ok);
  assert.match(markdown, /\| \$\(watch\) Session \|/);
  assert.match(markdown, /\| \$\(calendar\) Weekly \|/);
  const [session, week] = menuEntries(ok, NOW);
  assert.equal(session.label, "$(watch) Session (5h)", "the menu says what the icon means");
  assert.equal(week.label, "$(calendar) Weekly (7d)");
});

test("a screen reader hears the reading in words, both windows and their resets, whatever the text shows", () => {
  const label = (state, options, now = NOW) => statusView(state, COMMANDS, now, options).accessibility;
  const ok = { status: "ok", snapshot: SNAPSHOT };
  const words = "session 42%, resets in 2h 13m; week 18%, resets in 4d 2h";
  for (const options of [{}, { showWeekly: true }, { showResetTime: true }, { showWeekly: true, showResetTime: true }]) {
    assert.equal(label(ok, options), `Claude usage: ${words}`, JSON.stringify(options));
  }
  assert.equal(
    label({ status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + 1000 }),
    `Claude usage, rate limited, retrying automatically: ${words}`,
  );
  assert.equal(
    label({ status: "rateLimited", retryAt: NOW + 1000 }),
    "Claude usage, rate limited, retrying automatically: no reading yet",
  );
  assert.equal(
    label({ status: "ok", snapshot: { ...SNAPSHOT, fiveHourReset: null, sevenDayReset: "not a date" } }),
    "Claude usage: session 42%, reset time unknown; week 18%, reset time unknown",
  );
  assert.equal(label(ok, {}, Date.parse("2026-01-01T02:13:00Z")), "Claude usage: session 42%, resets now; week 18%, resets in 3d 23h");
  assert.equal(label({ status: "loading" }), "Claude usage: loading");
  assert.equal(label({ status: "noCreds" }), "Claude usage: no Claude Code login found");
  // A reading held over from before is read out as the last one, as the text shows it.
  assert.equal(label({ status: "expired", snapshot: SNAPSHOT }), `Claude usage: the stored token has expired; last reading: ${words}`);
  assert.equal(label({ status: "expired" }), "Claude usage: the stored token has expired");
  // The error's own text is in the hover, not read out with the item.
  assert.equal(
    label({ status: "error", snapshot: SNAPSHOT, error: "secret-ish detail" }),
    `Claude usage: the check failed, hover for the reason; last reading: ${words}`,
  );
  assert.equal(label({ status: "error", error: "secret-ish detail" }), "Claude usage: the check failed, hover for the reason");
  assert.equal(devView(view(ok)).accessibility, `Development build. Claude usage: ${words}`);
});

test("the text is flagged to turn yellow from 90% in the 5-hour session or in the 7-day week", () => {
  const warn = (fiveHour, sevenDay, status = "ok", options = {}) =>
    statusView({ status, snapshot: { ...SNAPSHOT, fiveHour, sevenDay }, retryAt: NOW + 1000 }, COMMANDS, NOW, options).warn;
  assert.equal(WARN_PCT, 90);
  assert.equal(warn(42.9, 18), false);
  assert.equal(warn(89.9, 89.9), false, "89.9 shows as 89%, so it is not flagged either");
  assert.equal(warn(90, 10), true, "the session alone");
  assert.equal(warn(10, 90), true, "the week alone");
  assert.equal(warn(100, 100), true);
  // It does not depend on the week being in the text: a week at 95% is a warning even when only the session is shown.
  assert.equal(warn(10, 95, "ok", { showWeekly: false }), true);
  assert.equal(warn(10, 95, "ok", { showWeekly: true }), true);
  // A rate limit, an expired login and a failed check still show the last reading, so they are flagged the same way.
  for (const status of ["rateLimited", "expired", "error"]) {
    assert.equal(warn(95, 10, status), true, status);
    assert.equal(warn(50, 10, status), false, status);
  }
});

test("a text with no number in it is never flagged, however high the old reading was", () => {
  for (const status of ["loading", "noCreds", "expired", "rateLimited", "error"]) {
    assert.equal(view({ status, retryAt: NOW + 1000, error: "x" }).warn, false, status);
  }
  // A held reading whose windows have both reset since it was taken shows no number, so it is not flagged either.
  const high = { ...SNAPSHOT, fiveHour: 99, sevenDay: 99 };
  const later = Date.parse("2026-01-06T00:00:00Z");
  for (const status of ["expired", "rateLimited", "error"]) {
    const state = { status, snapshot: high, retryAt: later + 1000, error: "x" };
    assert.equal(statusView(state, COMMANDS, later, { showWeekly: true }).text.includes("99"), false, status);
    assert.equal(statusView(state, COMMANDS, later).warn, false, status);
  }
});

test("the hover lists both windows one above the other, each with its usage, the time until it resets and the time it resets at, with no header, and when they were checked", () => {
  const { markdown } = view({ status: "ok", snapshot: SNAPSHOT });
  const table = markdown.split("\n").filter((l) => l.startsWith("|"));
  assert.deepEqual(table, [
    "| | | | | | | |",
    "| :-- | :-: | --: | :-: | :-- | :-: | :-- |",
    `| $(watch) Session | · | **42%** | · | 2h 13m | · | ${SESSION_AT} |`,
    `| $(calendar) Weekly | · | **18%** | · | 4d 2h | · | ${WEEK_AT} |`,
  ]);
  assert.doesNotMatch(markdown, /\(5h\)|\(7d\)|Used|Resets/, "no header and no window lengths: they are in the click menu");
  assert.match(markdown, /_Last checked: 14:32_/);
  assert.doesNotMatch(markdown, /[▰▱⏱]/, "the bars are in the click menu");
  assert.doesNotMatch(markdown, /```/);
});

test("the hover's table is a real one: the same number of columns in every row, the numbers aligned to the right", () => {
  const rows = view({ status: "ok", snapshot: SNAPSHOT })
    .markdown.split("\n")
    .filter((l) => l.startsWith("|"));
  assert.equal(new Set(rows.map((r) => r.split("|").length)).size, 1, "one column count for the header, the divider and the rows");
  const aligns = rows[1].split("|").slice(1, -1).map((a) => a.trim());
  assert.deepEqual(
    aligns,
    [":--", ":-:", "--:", ":-:", ":--", ":-:", ":--"],
    "the percentage is right-aligned, so 5% and 100% line up, and the dots stay put",
  );
});

test("the hover counts down to each reset from the time it is drawn, so drawing it again later shows less", () => {
  const state = { status: "ok", snapshot: SNAPSHOT };
  const at = (now) => statusView(state, COMMANDS, now).markdown;
  assert.match(at(NOW), /\| \$\(watch\) Session \| · \| \*\*42%\*\* \| · \| 2h 13m \|/);
  assert.match(at(NOW + 60_000), /\| \$\(watch\) Session \| · \| \*\*42%\*\* \| · \| 2h 12m \|/);
  assert.match(at(NOW + 60 * 60_000), /\| \$\(calendar\) Weekly \| · \| \*\*18%\*\* \| · \| 4d 1h \|/);
  assert.notEqual(at(NOW), at(NOW + 60_000), "a redraw a minute later is not the same text");
  assert.equal(at(NOW), at(NOW), "and a redraw at once is, which lets the item leave an open hover alone");
});

test("a window whose reset has passed or is unknown says so in the hover, and the usage still shows", () => {
  const hover = (snapshot, now = NOW) => statusView({ status: "ok", snapshot }, COMMANDS, now).markdown;
  assert.match(hover(SNAPSHOT, Date.parse("2026-01-01T02:13:00Z")), /\| \$\(watch\) Session \| · \| \*\*42%\*\* \| · \| now \|/);
  assert.match(hover({ ...SNAPSHOT, fiveHourReset: null }), /\| \$\(watch\) Session \| · \| \*\*42%\*\* \| · \| \? \|/);
  assert.match(hover({ ...SNAPSHOT, sevenDayReset: undefined }), /\| \$\(calendar\) Weekly \| · \| \*\*18%\*\* \| · \| \? \|/);
  assert.match(hover({ ...SNAPSHOT, sevenDayReset: "not a date" }), /\| \$\(calendar\) Weekly \| · \| \*\*18%\*\* \| · \| \? \|/);
  // With no time to reset at, the last two cells are empty, dot included, and the row keeps the table's columns.
  assert.match(hover(SNAPSHOT, Date.parse("2026-01-01T02:13:00Z")), /\| now \|  \|  \|\n/);
  assert.match(hover({ ...SNAPSHOT, sevenDayReset: null }), /\| \$\(calendar\) Weekly \| · \| \*\*18%\*\* \| · \| \? \|  \|  \|$/m);
});

test("a reset time from the API cannot add anything to the hover but a duration, a clock time, a question mark or now", () => {
  const evil = "[x](command:workbench.action.reloadWindow) | **injected**";
  const { markdown } = view({ status: "ok", snapshot: { ...SNAPSHOT, fiveHourReset: evil, sevenDayReset: evil } });
  assert.doesNotMatch(markdown, /injected|reloadWindow/);
  assert.equal(markdown.split("\n").filter((l) => l.startsWith("|")).length, 4);
});

test("a development build marks the text and the tooltip, and keeps everything else", () => {
  const plain = view({ status: "ok", snapshot: SNAPSHOT });
  const dev = devView(plain);
  assert.equal(dev.text, "$(sparkle) 42% DEV");
  assert.match(dev.markdown, /^\$\(beaker\) \*\*Development build\*\*, not the installed extension\n\n/);
  assert.ok(dev.markdown.endsWith(plain.markdown), "the tooltip is the normal one underneath");
  assert.equal(plain.text, "$(sparkle) 42%", "devView does not change its input");
  const high = { status: "ok", snapshot: { ...SNAPSHOT, fiveHour: 95 } };
  assert.equal(devView(view(high)).warn, true, "the colour flag survives the DEV marker");
});

test("loading", () => {
  const { text, markdown } = view({ status: "loading" });
  assert.equal(text, "$(sparkle) …");
  assert.match(markdown, /Loading/);
});

test("noCreds says how to sign in, and shows no old reading", () => {
  const { text, markdown } = view({ status: "noCreds" });
  assert.equal(text, "$(account) –");
  assert.match(markdown, /No Claude Code login found/);
  assert.doesNotMatch(markdown, /\| \$\(watch\) Session \|/);
});

test("expired explains the way out, names the setting and still shows the last reading", () => {
  const { text, markdown } = view({ status: "expired", snapshot: SNAPSHOT });
  assert.equal(text, "$(key) 42%");
  assert.equal(view({ status: "expired" }).text, "$(key) –", "no reading yet");
  assert.match(markdown, new RegExp(`${SETTINGS}\\.refreshExpiredToken`));
  assert.match(markdown, /\| \$\(watch\) Session \|/);
});

test("rateLimited shows a clock, the last reading, and that the extension retries by itself", () => {
  const state = { status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + 2 * 60_000 };
  const { text, markdown } = view(state);
  assert.equal(text, "$(clock) 42%");
  assert.match(markdown, /rate limiting requests\. The extension will retry automatically\./);
  assert.match(markdown, /\| \$\(watch\) Session \|/);
  assert.equal(view({ status: "rateLimited", retryAt: NOW + 1000 }).text, "$(clock) –", "no reading yet");
});

test("a reading held over from before gives no number for a window that has reset since: it says nothing about the new one", () => {
  const options = { showWeekly: true, showResetTime: true };
  const at = (state, now) => statusView(state, COMMANDS, now, options).text;
  const later = NOW + 3 * 60 * 60_000; // the session reset at 02:13, the week resets on the 5th
  assert.equal(at({ status: "expired", snapshot: SNAPSHOT }, later), "$(key) $(watch) – · $(calendar) 18% (3d 23h)");
  assert.equal(at({ status: "error", error: "x", snapshot: SNAPSHOT }, later), "$(error) $(watch) – · $(calendar) 18% (3d 23h)");
  assert.equal(at({ status: "rateLimited", snapshot: SNAPSHOT, retryAt: later + 1000 }, later), "$(clock) $(watch) – · $(calendar) 18% (3d 23h)");
  // A good reading too: the next check may be far off (a window nobody focuses), and the old number would stand until then.
  assert.equal(at({ status: "ok", snapshot: SNAPSHOT }, later), "$(watch) – · $(calendar) 18% (3d 23h)");
  // The hover still has the old reading in full, with when it was taken.
  assert.match(statusView({ status: "expired", snapshot: SNAPSHOT }, COMMANDS, later).markdown, /\| \$\(watch\) Session \| · \| \*\*42%\*\* \| · \| now \|/);
});

test("while a check the user asked for runs, the text keeps what it shows behind a spinning mark, and nothing else changes", () => {
  const ok = { status: "ok", snapshot: SNAPSHOT };
  const checking = (state, options = {}) => statusView(state, COMMANDS, NOW, { ...options, checking: true });
  assert.equal(checking(ok).text, "$(sync~spin) 42%");
  assert.equal(checking(ok, { showWeekly: true, showResetTime: true }).text, "$(sync~spin) $(watch) 42% (2h 13m) · $(calendar) 18% (4d 2h)");
  assert.equal(checking({ status: "error", error: "x" }, { showWeekly: true }).text, "$(sync~spin) $(watch) – · $(calendar) –");
  assert.equal(checking({ status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + 1000 }).text, "$(sync~spin) 42%");
  const high = { status: "ok", snapshot: { ...SNAPSHOT, fiveHour: 95 } };
  for (const state of [ok, high, { status: "noCreds" }]) {
    const { text: _a, ...plain } = view(state);
    const { text: _b, ...busy } = checking(state);
    assert.deepEqual(busy, plain, state.status);
  }
});

test("a rate limit shows no countdown, which read \"0m\" for the last minute of a wait", () => {
  for (const left of [3 * 60_000, 59_000, 30_000, 5_000, -1]) {
    const state = { status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + left };
    const hover = view(state).markdown;
    assert.doesNotMatch(hover, /next check|\b0m\b|in now/i, `hover, ${left} ms left`);
    // A button's name is not in the sentence: "Refresh Now" appears once, as the link in the footer.
    assert.equal(hover.match(/Refresh Now/g).length, 1, `hover, ${left} ms left`);
    const notice = menuEntries(state, NOW).find((e) => e.label === "$(clock) Rate limited");
    assert.match(notice.detail, /retry automatically/, `menu, ${left} ms left`);
  }
});

test("the menu says Claude is rate limiting and that it retries by itself, between the usage lines and the actions", () => {
  const entries = menuEntries({ status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + 3 * 60_000 }, NOW);
  assert.deepEqual(
    entries.map((e) => e.label),
    [
      "$(watch) Session (5h)",
      "$(calendar) Weekly (7d)",
      "$(clock) Rate limited",
      "$(history) Last checked",
      "",
      "$(refresh) Refresh Now",
      "$(graph-line) Show Usage Charts",
      "$(link-external) Open Usage in Browser",
      "$(key) Open Credentials File",
      "$(gear) Settings",
      "$(report) Report a Problem",
    ],
  );
  assert.equal(entries[2].detail, "Claude is rate limiting requests. The extension will retry automatically.");
  assert.equal(entries[2].action, undefined, "informational");
});

test("error shows the message and the last reading if there is one", () => {
  const withReading = view({ status: "error", error: "Usage fetch failed: HTTP 500", snapshot: SNAPSHOT });
  assert.equal(withReading.text, "$(error) 42%");
  assert.equal(view({ status: "error", error: "x" }).text, "$(error) –");
  assert.match(withReading.markdown, /\$\(error\) \*\*Error\.\*\* Usage fetch failed: HTTP 500/);
  assert.match(withReading.markdown, /\| \$\(watch\) Session \|/);
  assert.doesNotMatch(view({ status: "error", error: "x" }).markdown, /\| \$\(watch\) Session \|/);
});

test("an error message cannot inject Markdown or a command link into the tooltip", () => {
  const { markdown } = view({ status: "error", error: "[click](command:workbench.action.reloadWindow) `x` <b>" });
  assert.doesNotMatch(markdown, /\[click\]\(command:workbench/);
  assert.match(markdown, /\\\[click\\\]\\\(command:workbench/);
  assert.equal(escapeMarkdown("a_b*c"), "a\\_b\\*c");
});

test("an error message is one line, and the marks that open a fence, a heading or an entity are escaped", () => {
  const out = escapeMarkdown("first\n~~~\n# heading\r\n=====\n  $(error) &lt; x\ttab");
  assert.doesNotMatch(out, /[\n\r\t]/, "no line break survives, so nothing can start a block");
  assert.equal(out, String.raw`first \~\~\~ \# heading \=\=\=\=\= \$\(error\) \&lt; x tab`);
  const { markdown } = view({ status: "error", error: "boom\n[x](command:claudeLimitsMeter.openCredentials)" });
  assert.equal(markdown.split("\n").filter((l) => l.includes("boom")).length, 1, "the whole message sits on one line");
});

test("the menu lists both windows with bars and reset times, when they were checked, then the actions", () => {
  const entries = menuEntries({ status: "ok", snapshot: SNAPSHOT }, NOW);
  assert.deepEqual(
    entries.map((e) => e.label),
    [
      "$(watch) Session (5h)",
      "$(calendar) Weekly (7d)",
      "$(history) Last checked",
      "",
      "$(refresh) Refresh Now",
      "$(graph-line) Show Usage Charts",
      "$(link-external) Open Usage in Browser",
      "$(key) Open Credentials File",
      "$(gear) Settings",
      "$(report) Report a Problem",
    ],
  );
  assert.equal(entries[0].description, `▰▰▰▰▱▱▱▱▱▱ 42%   ⏱ 2h 13m · ${SESSION_AT}`);
  assert.equal(entries[1].description, `▰▰▱▱▱▱▱▱▱▱ 18%   ⏱ 4d 2h · ${WEEK_AT}`);
  assert.equal(entries[2].description, "14:32");
  assert.equal(entries[3].separator, true);
  assert.deepEqual(entries.filter((e) => e.action).map((e) => e.action), ["refresh", "showCharts", "openUsage", "openCredentials", "openSettings", "reportProblem"]);
  assert.equal(entries[0].action, undefined, "usage lines are informational");
  assert.equal(entries[2].action, undefined, "so is the last-checked line");
});

test("the menu with no reading says why, and has no last-checked line", () => {
  assert.equal(menuEntries({ status: "noCreds" }, NOW)[0].description, "no credentials");
  assert.equal(menuEntries({ status: "loading" }, NOW)[0].description, "no reading yet");
  assert.ok(!menuEntries({ status: "loading" }, NOW).some((e) => e.label.includes("Last checked")));
});

test("the menu explains a state that needs it, as plain text, between the usage and the actions", () => {
  const labels = (state) => menuEntries(state, NOW).map((e) => e.label);

  const noCreds = menuEntries({ status: "noCreds" }, NOW)[1];
  assert.equal(noCreds.label, "$(account) No Claude Code login found");
  assert.match(noCreds.detail, /Sign in to Claude Code first/);

  const expired = menuEntries({ status: "expired", snapshot: SNAPSHOT }, NOW)[2];
  assert.equal(expired.label, "$(key) Token expired");
  assert.match(expired.detail, new RegExp(`${SETTINGS}\\.refreshExpiredToken`));
  assert.doesNotMatch(expired.detail, /`/, "no Markdown in a QuickPick");

  const error = menuEntries({ status: "error", error: "Usage fetch failed: HTTP 500", snapshot: SNAPSHOT }, NOW)[2];
  assert.equal(error.label, "$(error) Error");
  assert.equal(error.detail, "Usage fetch failed: HTTP 500", "the message as it is, not escaped for Markdown");

  assert.equal(labels({ status: "ok", snapshot: SNAPSHOT }).length, 10, "an ok state needs no explanation");
});

test("the hover and the menu say the same thing about a state, as Markdown in one and plain text in the other", () => {
  const states = [
    { status: "loading" },
    { status: "noCreds" },
    { status: "expired", snapshot: SNAPSHOT },
    { status: "rateLimited", snapshot: SNAPSHOT, retryAt: NOW + 60_000, rateLimitStreak: 1 },
    { status: "error", error: "Usage fetch failed: HTTP 500" },
  ];
  for (const state of states) {
    const line = view(state).markdown.split("\n\n")[1];
    const [, icon, title] = /^\$\(([^)]+)\) \*\*(.+?)\.?\*\*/.exec(line);
    const entry = menuEntries(state, NOW).find((e) => e.label === `$(${icon}) ${title}`);
    assert.ok(entry, `${state.status}: the menu has the hover's "${title}"`);
    if (entry.detail) assert.ok(line.replace(/`/g, "").endsWith(entry.detail), `${state.status}: ${line}`);
  }
  assert.equal(view({ status: "noCreds" }).markdown.split("\n\n")[1], "$(account) **No Claude Code login found.** Sign in to Claude Code first: run `claude` in a terminal and authenticate.");
  assert.equal(view({ status: "loading" }).markdown.split("\n\n")[1], "$(sync~spin) **Loading…**");
});

test("the usage page is Claude's own settings page, over https, and the click menu offers to open it in every state", () => {
  const url = new URL(USAGE_PAGE_URL);
  assert.equal(url.protocol, "https:");
  assert.equal(url.hostname, "claude.ai");
  assert.equal(url.pathname, "/settings/usage");
  assert.equal(url.search + url.hash, "", "nothing is added to the address: no token, no reading");

  for (const status of ["loading", "ok", "noCreds", "expired", "rateLimited", "error"]) {
    const state = { status, snapshot: SNAPSHOT, retryAt: NOW + 1000, error: "x" };
    const open = menuEntries(state, NOW).filter((e) => e.action === "openUsage");
    assert.equal(open.length, 1, `${status}: one entry in the click menu`);
    assert.equal(open[0].label, "$(link-external) Open Usage in Browser", status);
  }
  // With no login there is still a usage page to look at, so the entry is not hidden with the readings.
  assert.ok(menuEntries({ status: "noCreds" }, NOW).some((e) => e.action === "openUsage"));
});

// ── a model's own limit ──

const withModels = (...models) => ({ status: "ok", snapshot: { ...SNAPSHOT, breakdown: { models } } });
const OPUS_RESET = "2026-01-05T02:00:00+00:00";

test("a model's own weekly limit is a row of the hover and of the menu once that model has been used", () => {
  const state = withModels({ name: "Opus", pct: 51.9, resetsAt: OPUS_RESET }, { name: "Sonnet", pct: 0 }, { name: "Haiku", pct: 0.9 });
  const rows = view(state).markdown.split("\n").filter((l) => l.startsWith("| $("));
  assert.deepEqual(rows, [
    `| ${SESSION_ICON} Session | · | **42%** | · | 2h 13m | · | ${SESSION_AT} |`,
    `| ${WEEK_ICON} Weekly | · | **18%** | · | 4d 2h | · | ${WEEK_AT} |`,
    `| ${WEEK_ICON} Weekly Opus | · | **51%** | · | 4d 2h | · | ${WEEK_AT} |`,
  ]);
  const entries = menuEntries(state, NOW);
  assert.deepEqual(entries.slice(0, 4).map((e) => e.label), [`${SESSION_ICON} Session (5h)`, `${WEEK_ICON} Weekly (7d)`, `${WEEK_ICON} Weekly Opus (7d)`, "$(history) Last checked"]);
  assert.equal(entries[2].description, `▰▰▰▰▰▱▱▱▱▱ 51%   ⏱ 4d 2h · ${WEEK_AT}`);
  assert.equal(entries[2].action, undefined, "informational, like the windows' rows");
});

test("a model nobody used this week has no row: its limit is on the charts' page only", () => {
  for (const state of [withModels({ name: "Opus", pct: 0, resetsAt: OPUS_RESET }), withModels(), { status: "ok", snapshot: { ...SNAPSHOT, breakdown: { products: [] } } }]) {
    assert.doesNotMatch(view(state).markdown, /Opus/);
    assert.equal(view(state).markdown, view({ status: "ok", snapshot: SNAPSHOT }).markdown);
    assert.deepEqual(menuEntries(state, NOW), menuEntries({ status: "ok", snapshot: SNAPSHOT }, NOW));
  }
});

test("a model's limit with no reset of its own takes the week's, and a reading held over still lists it", () => {
  const state = withModels({ name: "Opus", pct: 7 });
  assert.match(view(state).markdown, new RegExp(`Weekly Opus \\| · \\| \\*\\*7%\\*\\* \\| · \\| 4d 2h \\| · \\| ${WEEK_AT} \\|`));
  const held = { ...state, status: "rateLimited", retryAt: NOW + 60_000, rateLimitStreak: 1 };
  assert.match(view(held).markdown, /Weekly Opus/);
  assert.ok(menuEntries(held, NOW).some((e) => e.label.includes("Weekly Opus")));
});

test("a model's limit does not colour the text or change it: they are the two windows'", () => {
  const state = withModels({ name: "Opus", pct: 99, resetsAt: OPUS_RESET });
  const plain = view({ status: "ok", snapshot: SNAPSHOT });
  assert.equal(view(state).warn, false);
  assert.equal(view(state).text, plain.text);
  assert.equal(view(state).accessibility, plain.accessibility);
});

test("a model's name is text from outside: escaped in the hover, and no icon of its choosing in the menu", () => {
  const state = withModels({ name: "$(trash) [x](command:evil) | **b**", pct: 5, resetsAt: OPUS_RESET });
  const { markdown } = view(state);
  assert.deepEqual(markdown.match(/\]\(command:[^)]*\)/g), ["](command:ext.refresh)", "](command:ext.openSettings)"], "no link of its own");
  assert.match(markdown, /Weekly \\\$\\\(trash\\\) \\\[x\\\]\\\(command:evil\\\) \\\| \\\*\\\*b\\\*\\\* \| · \| \*\*5%\*\*/);
  assert.equal(menuEntries(state, NOW)[2].label, `${WEEK_ICON} Weekly $ (trash) [x](command:evil) | **b** (7d)`);
});

test("a good reading whose window has reset since is not shown in yellow, or at all, however high it was", () => {
  const high = { ...SNAPSHOT, fiveHour: 95 };
  const later = NOW + 3 * 60 * 60_000; // an hour after the session reset
  const before = statusView({ status: "ok", snapshot: high }, COMMANDS, NOW, { showResetTime: true });
  assert.deepEqual([before.text, before.warn], ["$(sparkle) 95% (2h 13m)", true]);
  const after = statusView({ status: "ok", snapshot: high }, COMMANDS, later, { showResetTime: true });
  assert.deepEqual([after.text, after.warn], ["$(sparkle) –", false]);
  // A window with no reset to go by keeps its number: there is nothing to say it is over.
  assert.equal(statusView({ status: "ok", snapshot: { ...high, fiveHourReset: null } }, COMMANDS, later).text, "$(sparkle) 95%");
});

test("with no credentials file to open, macOS is told the login is in the Keychain, and nobody there to sign in", () => {
  assert.equal(noCredentialsFile("/home/ana/.claude/.credentials.json", "linux"), "Could not open /home/ana/.claude/.credentials.json. Sign in to Claude Code first.");
  assert.equal(noCredentialsFile("C:\\Users\\ana\\.claude\\.credentials.json", "win32").endsWith("Sign in to Claude Code first."), true);
  const mac = noCredentialsFile("/Users/ana/.claude/.credentials.json", "darwin");
  assert.match(mac, /keeps its login in the Keychain, not in a file/);
  assert.doesNotMatch(mac, /Sign in/);
});
