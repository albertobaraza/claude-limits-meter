// How a State looks: the status-bar text, the hover tooltip (Markdown) and the click menu.
// Free of any `vscode` import, so it is unit-tested with plain node.

import type { ModelLimit } from "./breakdown";
import { bar, clockTime, pct, resetClock, resetMs, timeLeft } from "./format";
import type { WindowKey } from "./history";
import type { Snapshot, State, Status } from "./state";

export const SETTINGS = "claudeLimitsMeter";

/** From this usage, in either window, the status-bar text turns yellow. */
export const WARN_PCT = 90;

/**
 * The page where Claude shows the same usage in detail. The menu's "Open Usage in Browser" opens it in the user's own browser:
 * this extension never requests it, and it is a fixed address, not one a setting or a reading can change.
 */
export const USAGE_PAGE_URL = "https://claude.ai/settings/usage";

/**
 * The codicons that stand for the two windows wherever VS Code draws them: in the status-bar text instead of "5h" and "7d"
 * (where they also take the place of the sparkle, so the text does not carry three icons), and
 * on the hover's and the menu's rows, so the menu's "Session (5h)" and "Weekly (7d)" say what they mean. Not `$(clock)`: that
 * is the rate limit's.
 */
export const SESSION_ICON = "$(watch)";
export const WEEK_ICON = "$(calendar)";

/** What the two windows are called where there is room for it: the click menu's rows and the charts' headings. */
export const WINDOW_TITLE: Record<WindowKey, string> = { fiveHour: "Session (5h)", sevenDay: "Weekly (7d)" };

export interface StatusView {
  /** Status-bar text; may contain $(codicon) markers. */
  text: string;
  /**
   * The reading the text shows is at or over WARN_PCT in the 5-hour session or the 7-day week (whether or not the text
   * shows the week): the item draws its text in the warning colour.
   */
  warn: boolean;
  /** Hover tooltip: a short summary, as Markdown with command links. */
  markdown: string;
  /** What a screen reader says for the item: the text in words, since the icons that label the windows are not read. */
  accessibility: string;
}

export interface ViewOptions {
  /** Show the 7-day week next to the 5-hour session in the status-bar text (the `showWeekly` setting). */
  showWeekly?: boolean;
  /** Show when each window in the status-bar text resets, after its usage (the `showResetTime` setting). */
  showResetTime?: boolean;
  /**
   * How a reset is given (the `resetTimeFormat` setting): the time left ("2h 13m", the default) or the local clock time it
   * resets at ("15:40", "Mon 03:00"). Used by the status-bar text and the screen-reader label; the hover and the menu show
   * both.
   */
  resetTimeFormat?: ResetTimeFormat;
  /**
   * A check the user asked for (Refresh Now) is running: the text keeps what it shows, behind a spinning mark in place of
   * the state's.
   */
  checking?: boolean;
}

export type ResetTimeFormat = "timeLeft" | "clockTime";

/** A reset in the chosen format; anything but "clockTime" is the time left, so a stray setting value falls back to it. */
function resetText(reset: string | null | undefined, now: number, format: ResetTimeFormat | undefined): string {
  return format === "clockTime" ? resetClock(reset, now) : timeLeft(reset, now);
}

export interface MenuEntry {
  label: string;
  description?: string;
  /** A second, longer line under the label. */
  detail?: string;
  /** Picking the entry runs this; entries without one are informational. */
  action?: "refresh" | "showCharts" | "openUsage" | "openCredentials" | "openSettings" | "reportProblem";
  separator?: true;
}

/** The commands the hover links to. The click menu has more entries, but a hover is only for the quick ones. */
export interface Commands {
  refresh: string;
  openSettings: string;
}

/**
 * When a window resets, for the hover and the menu: how long until it and the clock time it resets at, both whatever
 * `resetTimeFormat` the status-bar text uses. `at` is undefined when there is no clock time to give: a reset that is unknown
 * ("?") or has passed ("now").
 */
function resetBoth(reset: string | null | undefined, now: number): { left: string; at?: string } {
  const left = timeLeft(reset, now);
  return left === "?" || left === "now" ? { left } : { left, at: resetClock(reset, now) };
}

/**
 * The limits models have of their own that the hover and the menu list under the two windows: only those of a model used
 * in the week the reading is of, to the percent (`pct` truncates). The extension cannot know which model is in use, but a
 * limit nothing has been spent from says nothing to somebody who does not use that model, so it is left to the charts'
 * page. The reset is the limit's own, or the week's when Claude gave none for it.
 */
function shownModels(s: Snapshot): ModelLimit[] {
  return (s.breakdown?.models ?? [])
    .filter((m) => Math.trunc(m.pct) >= 1)
    .map((m) => ({ ...m, resetsAt: m.resetsAt ?? s.sevenDayReset ?? undefined }));
}

/** What a model's weekly limit is called on its row: "Weekly Opus". The name is text from outside. */
const modelTitle = (m: ModelLimit) => `Weekly ${m.name}`;

/**
 * The hover's summary of the two windows: one row each, in a table so the columns line up, with how much is used, how long
 * until it resets and the clock time it resets at ("15:40", "Mon 03:00"), each row starting with its window's icon. The bars, and the "(5h)" and "(7d)", are only in the click menu. The table has no header text (Markdown
 * wants a header row, so it is an empty one, which takes no visible room). The "·" between the columns are columns of their own:
 * in the cell of a right-aligned percentage a dot would move with the number of digits, in a column it stays in line.
 * Under them, a row for each model's own limit that is in use (`shownModels`). Everything in the table is a number or a
 * duration, but for a model's name, which is escaped.
 */
function summaryTable(s: Snapshot, now: number): string {
  // A reset with no clock time leaves its last two cells empty, dot included, rather than a dot pointing at nothing.
  const row = (label: string, used: number, reset: string | null | undefined) => {
    const { left, at } = resetBoth(reset, now);
    return `| ${label} | · | **${pct(used)}** | · | ${left} | ${at ? "·" : ""} | ${at ?? ""} |`;
  };
  return [
    "| | | | | | | |",
    "| :-- | :-: | --: | :-: | :-- | :-: | :-- |",
    row(`${SESSION_ICON} Session`, s.fiveHour, s.fiveHourReset),
    row(`${WEEK_ICON} Weekly`, s.sevenDay, s.sevenDayReset),
    ...shownModels(s).map((m) => row(`${WEEK_ICON} ${escapeMarkdown(modelTitle(m))}`, m.pct, m.resetsAt)),
  ].join("\n");
}

/** One window as the status-bar text gives it: how much of it is used and when it resets. */
interface WindowUsage {
  used: number;
  reset: string | null | undefined;
}

/**
 * The 5-hour session and the 7-day week as the status-bar text gives them, from the reading the state holds, or undefined
 * for a window with no number to give. A reading says nothing any more about a window that has reset since it was taken,
 * so that window is left without a number, as in a state with no reading at all. That holds for a good reading too: the
 * next check may be far off (a window nobody focuses, a long interval), and the old number would stand, in yellow.
 */
function shownWindows(state: State, now: number): [WindowUsage | undefined, WindowUsage | undefined] {
  const s = state.snapshot;
  if (!s) return [undefined, undefined];
  const one = (used: number, reset: string | null | undefined) => (resetMs(reset) <= now ? undefined : { used, reset });
  return [one(s.fiveHour, s.fiveHourReset), one(s.sevenDay, s.sevenDayReset)];
}

/**
 * The numbers in the status-bar text, laid out the way the settings ask whatever the state: the 5-hour session alone, or
 * next to the 7-day week with each marked by its icon (SESSION_ICON, WEEK_ICON), each followed by when
 * it resets when `showResetTime` is on: the time left ("42% (2h 13m)") or, with `resetTimeFormat` "clockTime", the clock time
 * ("42% (15:40)"). A reset time the reading did not give, or could not be read, is left out rather than shown as "(?)": the
 * hover still says "?". The time left counts down with the extension's once-a-minute render. A window with no number
 * (`shownWindows`) shows `placeholder` instead, and no reset time.
 */
function usageText(
  [fiveHour, sevenDay]: [WindowUsage | undefined, WindowUsage | undefined],
  placeholder: string,
  now: number,
  { showWeekly = false, showResetTime = false, resetTimeFormat }: ViewOptions,
): string {
  const one = (w: WindowUsage | undefined) => {
    if (!w) return placeholder;
    const left = showResetTime ? resetText(w.reset, now, resetTimeFormat) : undefined;
    return `${pct(w.used)}${left && left !== "?" ? ` (${left})` : ""}`;
  };
  const five = one(fiveHour);
  return showWeekly ? `${SESSION_ICON} ${five} · ${WEEK_ICON} ${one(sevenDay)}` : five;
}

/**
 * The reading in words for a screen reader: both windows, whatever the text shows, with when each resets in the chosen
 * format ("resets in 2h 13m", "resets at Mon 03:00"). The numbers are the text's (truncated).
 */
function readingInWords(s: Snapshot, now: number, format: ResetTimeFormat | undefined): string {
  const resets = (reset: string | null | undefined) => {
    const left = resetText(reset, now, format);
    if (left === "?") return "reset time unknown";
    if (left === "now") return "resets now";
    return format === "clockTime" ? `resets at ${left}` : `resets in ${left}`;
  };
  return (
    `session ${pct(s.fiveHour)}, ${resets(s.fiveHourReset)}; ` +
    `week ${pct(s.sevenDay)}, ${resets(s.sevenDayReset)}`
  );
}

function accessibilityLabel(state: State, now: number, format: ResetTimeFormat | undefined): string {
  const s = state.snapshot;
  const last = s ? `; last reading: ${readingInWords(s, now, format)}` : "";
  switch (state.status) {
    case "loading":
      return "Claude usage: loading";
    case "noCreds":
      return "Claude usage: no Claude Code login found";
    case "expired":
      return `Claude usage: the stored token has expired${last}`;
    case "rateLimited":
      return `Claude usage, rate limited, retrying automatically: ${s ? readingInWords(s, now, format) : "no reading yet"}`;
    case "error":
      return `Claude usage: the check failed, hover for the reason${last}`;
    case "ok":
      return `Claude usage: ${readingInWords(state.snapshot, now, format)}`;
  }
}

/** Text for the trusted tooltip: one line (a newline could start a fence, a heading or a list) with every Markdown mark escaped. */
export function escapeMarkdown(s: string): string {
  return s.replace(/\s+/g, " ").replace(/[\\`*_{}[\]()#+\-.!|<>~=&$]/g, "\\$&");
}

/**
 * The mark of a state that needs a look: in front of the status-bar text in place of the sparkle (`statusText`), and at the
 * start of the state's line in the hover and the menu (`notice`), so the three say it the same way.
 */
const STATUS_ICON: Record<Exclude<Status, "ok" | "loading">, string> = {
  noCreds: "account",
  expired: "key",
  rateLimited: "clock",
  error: "error",
};

/**
 * What a state that needs explaining says, once for both places it is said: the hover, as Markdown, and the click menu, as
 * plain text. `detail` is ours, with `code` in backticks (dropped in the menu), unless `fromOutside`: then it is somebody
 * else's text (an error message), escaped in the hover and shown as it is in the menu.
 */
interface Notice {
  icon: string;
  title: string;
  detail?: string;
  fromOutside?: true;
}

function notice(state: State): Notice | undefined {
  switch (state.status) {
    case "loading":
      return { icon: "sync~spin", title: "Loading…" };
    case "noCreds":
      return {
        icon: STATUS_ICON.noCreds,
        title: "No Claude Code login found",
        detail: "Sign in to Claude Code first: run `claude` in a terminal and authenticate.",
      };
    case "expired":
      return {
        icon: STATUS_ICON.expired,
        title: "Token expired",
        detail:
          "It renews the next time Claude Code is used, and this bar picks it up automatically. To renew it from here " +
          `instead, enable \`${SETTINGS}.refreshExpiredToken\` (not available for the macOS Keychain).`,
      };
    case "rateLimited":
      // No countdown: it rounds to whole minutes, so the last minute of a wait read "0m". Refresh Now is the button.
      return { icon: STATUS_ICON.rateLimited, title: "Rate limited", detail: "Claude is rate limiting requests. The extension will retry automatically." };
    case "error":
      return { icon: STATUS_ICON.error, title: "Error", detail: state.error, fromOutside: true };
    case "ok":
      return undefined;
  }
}

/** A notice as one line of the hover: "$(key) **Token expired.** It renews…". */
function noticeMarkdown(n: Notice): string {
  if (!n.detail) return `$(${n.icon}) **${n.title}**`;
  return `$(${n.icon}) **${n.title}.** ${n.fromOutside ? escapeMarkdown(n.detail) : n.detail}`;
}

/**
 * The text keeps the layout the settings ask for in every state, and the state shows as the mark in front of it:
 *
 * - ok: the reading, behind the sparkle, or with the week shown behind nothing, as its icons mark the item well enough
 *   (two icons, not three);
 * - a state that needs a look (no login, an expired token, a rate limit, a failed check): its STATUS_ICON in place of the sparkle,
 *   in front of the week's icons too, since it says something they do not. Its text is the last reading if there is one,
 *   with a "–" for any number it does not have;
 * - the first check: "…" for every number, behind the sparkle as for ok;
 * - a check the user asked for (`checking`): a spinning mark in front of whatever the state shows.
 */
function statusText(state: State, now: number, options: ViewOptions): string {
  const usage = usageText(shownWindows(state, now), state.status === "loading" ? "…" : "–", now, options);
  const icon = options.checking ? "sync~spin" : state.status === "ok" || state.status === "loading" ? undefined : STATUS_ICON[state.status];
  if (icon) return `$(${icon}) ${usage}`;
  return options.showWeekly ? usage : `$(sparkle) ${usage}`;
}

export function statusView(
  state: State,
  commands: Commands,
  now = Date.now(),
  options: ViewOptions = {},
): StatusView {
  const s = state.snapshot;
  const n = notice(state);
  let markdown = `**Claude usage**${n ? `\n\n${noticeMarkdown(n)}` : ""}`;
  if (s) markdown += `\n\n${summaryTable(s, now)}\n\n_Last checked: ${clockTime(s.checkedAt)}_`;
  markdown += `\n\n[Refresh Now](command:${commands.refresh}) · [Settings](command:${commands.openSettings})`;
  // Coloured by the numbers the text shows (the week's whether or not it is in the text), never by one it leaves out.
  const warn = shownWindows(state, now).some((w) => w !== undefined && w.used >= WARN_PCT);
  return { text: statusText(state, now, options), markdown, warn, accessibility: accessibilityLabel(state, now, options.resetTimeFormat) };
}

/**
 * What *Open Credentials File* says when there is no file to open. On macOS that is the usual case for somebody who is
 * signed in: Claude Code keeps the login in the Keychain there, so "sign in first" would be wrong.
 */
export function noCredentialsFile(file: string, platform: NodeJS.Platform): string {
  return platform === "darwin"
    ? `Could not open ${file}. On macOS Claude Code keeps its login in the Keychain, not in a file.`
    : `Could not open ${file}. Sign in to Claude Code first.`;
}

/** The view of a development build (F5 or a test host), marked so it is not mistaken for the installed extension. */
export function devView(view: StatusView): StatusView {
  return {
    ...view,
    text: `${view.text} DEV`,
    markdown: `$(beaker) **Development build**, not the installed extension\n\n${view.markdown}`,
    accessibility: `Development build. ${view.accessibility}`,
  };
}

export function menuEntries(state: State, now = Date.now()): MenuEntry[] {
  const entries: MenuEntry[] = [];
  const s = state.snapshot;
  if (s) {
    for (const w of [
      { label: `${SESSION_ICON} ${WINDOW_TITLE.fiveHour}`, pct: s.fiveHour, reset: s.fiveHourReset },
      { label: `${WEEK_ICON} ${WINDOW_TITLE.sevenDay}`, pct: s.sevenDay, reset: s.sevenDayReset },
      // A name is text from outside, and the menu draws "$(name)" as an icon: the "$" is taken apart from the bracket.
      ...shownModels(s).map((m) => ({ label: `${WEEK_ICON} ${modelTitle(m).replace(/\$\(/g, "$ (")} (7d)`, pct: m.pct, reset: m.resetsAt })),
    ]) {
      const { left, at } = resetBoth(w.reset, now);
      entries.push({
        label: w.label,
        description: `${bar(w.pct)} ${pct(w.pct)}   ⏱ ${left}${at ? ` · ${at}` : ""}`,
      });
    }
  } else {
    entries.push({ label: "$(pulse) Usage", description: state.status === "noCreds" ? "no credentials" : "no reading yet" });
  }
  const n = notice(state);
  if (n) entries.push({ label: `$(${n.icon}) ${n.title}`, detail: n.fromOutside ? n.detail : n.detail?.replace(/`/g, "") });
  if (s) entries.push({ label: "$(history) Last checked", description: clockTime(s.checkedAt) });
  entries.push(
    { label: "", separator: true },
    { label: "$(refresh) Refresh Now", action: "refresh" },
    { label: "$(graph-line) Show Usage Charts", action: "showCharts" },
    { label: "$(link-external) Open Usage in Browser", action: "openUsage" },
    { label: "$(key) Open Credentials File", action: "openCredentials" },
    { label: "$(gear) Settings", action: "openSettings" },
    { label: "$(report) Report a Problem", action: "reportProblem" },
  );
  return entries;
}
