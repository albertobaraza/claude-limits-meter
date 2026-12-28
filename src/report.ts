// The problem report: what somebody with a problem can send us, as Markdown they read first. It is made only of what
// the extension already shows or logs (versions, the system, where the login was found, the state, the settings and the
// last log lines), so it holds no token, and it leaves out the usage numbers and the home folder, which names the user.
// Nothing here sends it: the command shows it, copies it and offers to open ISSUES_URL in the browser. No vscode import.

import type { LoginSeen } from "./claude";
import { span } from "./format";
import type { State } from "./state";

/**
 * Where a report goes, if its reader chooses to send it. A fixed address the extension never requests: the browser opens
 * it, with nothing added to it (the report is pasted by hand).
 */
export const ISSUES_URL = "https://github.com/albertobaraza/claude-limits-meter/issues/new";

/** The button under the report, and what is said above it. */
export const OPEN_ISSUE = "Open a GitHub Issue";
export const reportNotice = (copied: boolean): string =>
  `${copied ? "The report is copied to the clipboard. " : ""}It holds no token: read it, then paste it into a new issue.`;

/** How much of the log goes into a report. */
const LOG_LINES = 60;
const LINE_LENGTH = 300;

export interface ReportInput {
  extension: string;
  vscode: string;
  platform: string;
  arch: string;
  /** `vscode.env.remoteName`: "wsl", "ssh-remote", "dev-container"…, or nothing for a local window. */
  remote?: string;
  /** Where the last check found the login; nothing before the first one. */
  login?: LoginSeen;
  state: State;
  /** The extension's settings by name, as VS Code gives them. */
  settings: Record<string, unknown>;
  /** The Output channel's lines, oldest first. */
  log: string[];
  home: string;
  now: number;
}

const LOGIN: Record<LoginSeen, string> = {
  keychain: "found in the macOS Keychain",
  file: "found in the credentials file",
  none: "none found",
  unsure: "none found, but the Keychain did not answer or the credentials file could not be read",
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A line of the log or an error, made safe to pass on: the home folder is written `~` (its path names the user), anything
 * shaped like an Anthropic key is taken out (none is ever logged: this is the second lock), and a fence cannot be closed.
 */
export function scrub(text: string, home: string): string {
  // A home that is the root (no home folder at all) is in every path, and is not a name.
  const named = home.length > 3 ? text.replace(new RegExp(escapeRegExp(home), /\\/.test(home) ? "gi" : "g"), "~") : text;
  return named
    .replace(/sk-ant-[\w-]+/g, "[redacted]")
    .replace(/`{3,}/g, "'''")
    .slice(0, LINE_LENGTH);
}

/** A setting's value as the report shows it: numbers, switches and one-word choices as they are, any other text only as set or not. */
function settingText(value: unknown): string {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (typeof value === "string") return /^[A-Za-z]{1,24}$/.test(value) ? value : value ? "(set)" : "(empty)";
  return "(other)";
}

function stateText(state: State, home: string): string {
  switch (state.status) {
    case "loading":
      return "no check has finished yet";
    case "noCreds":
      return "no Claude Code login";
    case "ok":
      return "ok";
    case "expired":
      return "the login's token has expired";
    case "rateLimited":
      return `rate limited by Claude (429), ${state.rateLimitStreak} in a row`;
    case "error":
      return `error: ${scrub(state.error, home)}`;
  }
}

export function problemReport(input: ReportInput): string {
  const remote = input.remote === undefined ? "none" : /^[\w.-]{1,40}$/.test(input.remote) ? input.remote : "other";
  const reading = input.state.snapshot ? `${span(Math.max(0, input.now - input.state.snapshot.checkedAt))} ago` : "none";
  const settings = Object.entries(input.settings).map(([key, value]) => `${key}=${settingText(value)}`);
  const log = input.log.slice(-LOG_LINES).map((line) => scrub(line, input.home));
  return [
    "## Claude Limits Meter: problem report",
    "",
    "<!-- Say here what you expected and what happened instead. -->",
    "",
    `- Extension: ${input.extension}`,
    `- VS Code: ${input.vscode}`,
    `- System: ${input.platform} ${input.arch}, remote: ${remote}`,
    `- Claude Code login: ${input.login ? LOGIN[input.login] : "not looked for yet"}`,
    `- State: ${stateText(input.state, input.home)}`,
    `- Last reading: ${reading}`,
    `- Settings: ${settings.join(", ")}`,
    "",
    `<details><summary>Log, last ${log.length} lines</summary>`,
    "",
    "```text",
    ...log,
    "```",
    "",
    "</details>",
    "",
    "_Made by the extension's Report a Problem command. It holds no token and no usage numbers._",
    "",
  ].join("\n");
}
