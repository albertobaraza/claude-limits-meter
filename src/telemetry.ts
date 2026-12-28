// Telemetry: at most one event a day from a machine, and one more for each new kind of failure that day, saying which
// system and versions the extension runs on and whether reading the usage worked. It is how a platform nobody here can
// try (macOS, Windows) is known to work or not.
//
// An event is built here field by field from fixed lists of values, and the endpoint (telemetry/server.js) accepts
// nothing else: no token, no fingerprint of the login, no usage number, no path, no name, no free text and no
// identifier of the user, the machine or the installation. This module imports nothing that can read a login (a unit
// test reads its `require`s), and the address it sends to is fixed: TELEMETRY_URL. No vscode import.

import type { LoginSeen } from "./claude";
import type { State } from "./state";

/**
 * Where events go: the endpoint in telemetry/, on Cloud Run. With no address nothing would be sent, nothing asked and
 * no notice shown, whatever the settings say.
 */
export const TELEMETRY_URL = "https://claude-limits-meter-telemetry-hwj7m7sjcq-uc.a.run.app/v1/event";

/** What the notice says, once, before anything is sent, and its two buttons. */
export const NOTICE =
  "Claude Limits Meter sends anonymous diagnostics about once a day: your system, the versions, and whether reading your usage " +
  "worked. No token, no usage numbers, nothing that identifies you.";
export const NOTICE_TURN_OFF = "Turn Off";
export const NOTICE_DETAILS = "Details";

/** Nothing is sent before the notice has been up this long, so that "Turn Off" comes first for whoever wants it. */
export const NOTICE_GRACE_MS = 10 * 60_000;

/** The failures one machine reports in a day, at most: a status that flaps must not become a stream. */
const MAX_PROBLEMS_A_DAY = 4;

const PLATFORMS = ["linux", "darwin", "win32"];
const ARCHS = ["x64", "arm64"];
const REMOTES = ["wsl", "ssh-remote", "dev-container", "attached-container", "codespaces", "tunnel"];
const SETTINGS = ["showWeekly", "showResetTime", "clockTime", "checkWhenUnfocused", "refreshExpiredToken", "commandLine", "customInterval"] as const;

export interface TelemetryEvent {
  v: 1;
  /** `daily`: the first check of the day. `problem`: a failure that day's events have not told yet. */
  event: "daily" | "problem";
  extension: string;
  vscode: string;
  platform: string;
  arch: string;
  remote: string;
  login: LoginSeen;
  status: Exclude<State["status"], "loading">;
  /** The kind of error, for `status: "error"` only (see `errorKind`). */
  error?: string;
  /** Which settings are not at their default, as yes or no. */
  settings: Record<(typeof SETTINGS)[number], boolean>;
}

/** What an event is made from, as the extension has it. None of it goes out as it is: see `telemetryEvent`. */
export interface Facts {
  extension: string;
  vscode: string;
  platform: string;
  arch: string;
  /** `vscode.env.remoteName`. */
  remote?: string;
  login?: LoginSeen;
  state: State;
  /** The extension's settings by name, as VS Code gives them. */
  settings: Record<string, unknown>;
}

const oneOf = (value: unknown, allowed: readonly string[], otherwise: string): string =>
  typeof value === "string" && allowed.includes(value) ? value : otherwise;

/** "1.125.0" of "1.125.0-insider": the three numbers, or 0.0.0 for anything that does not start with them. */
const version = (text: string): string => /^\d{1,4}\.\d{1,4}\.\d{1,4}/.exec(text)?.[0] ?? "0.0.0";

/**
 * The kind of an error, from the text it is shown as (`describeError` in state.ts, whose texts are our own): the HTTP
 * status, a timeout, the network's error code, or `other`. Never the text.
 */
export function errorKind(message: string): string {
  const http = /\bHTTP (\d{3})\b/.exec(message);
  if (http) return `http-${http[1]}`;
  if (message === "Request timed out") return "timeout";
  const network = /^Network error(?: \(([A-Z0-9_]{2,40})\))?$/.exec(message);
  if (network) return network[1] ? `network-${network[1]}` : "network";
  return "other";
}

/** The event these facts make, or none while no check has finished. */
export function telemetryEvent(event: TelemetryEvent["event"], facts: Facts): TelemetryEvent | undefined {
  const { state, settings } = facts;
  if (state.status === "loading") return undefined;
  const on = (name: string) => settings[name] === true;
  return {
    v: 1,
    event,
    extension: version(facts.extension),
    vscode: version(facts.vscode),
    platform: oneOf(facts.platform, PLATFORMS, "other"),
    arch: oneOf(facts.arch, ARCHS, "other"),
    remote: facts.remote === undefined ? "none" : oneOf(facts.remote, REMOTES, "other"),
    login: facts.login ?? "unsure",
    status: state.status,
    ...(state.status === "error" ? { error: errorKind(state.error) } : {}),
    settings: {
      showWeekly: on("showWeekly"),
      showResetTime: on("showResetTime"),
      clockTime: settings.resetTimeFormat === "clockTime",
      checkWhenUnfocused: on("checkWhenUnfocused"),
      refreshExpiredToken: on("refreshExpiredToken"),
      commandLine: on("commandLine"),
      customInterval: typeof settings.pollIntervalSeconds === "number" && settings.pollIntervalSeconds !== 60,
    },
  };
}

/** What this machine has sent on `day` (UTC, "2026-01-31"): `daily`, and a key for each failure told. */
export interface Sent {
  day: string;
  keys: string[];
}

const isSent = (x: unknown): x is Sent =>
  typeof x === "object" && x !== null && typeof (x as Sent).day === "string" && Array.isArray((x as Sent).keys);

/**
 * The event to send now, if any, and the record to keep once it is taken: the day's first check, then each failure the
 * day's events have not told, up to a few. `sent` is what was kept last, whatever it is (it comes from storage).
 */
export function dueEvent(facts: Facts, sent: unknown, now: number): { event: TelemetryEvent; sent: Sent } | undefined {
  const status = facts.state.status;
  if (status === "loading") return undefined;
  const day = new Date(now).toISOString().slice(0, 10);
  const keys = isSent(sent) && sent.day === day ? sent.keys.filter((key) => typeof key === "string") : [];
  const failure = status === "ok" ? undefined : `problem:${status}${facts.state.status === "error" ? `:${errorKind(facts.state.error)}` : ""}`;
  const kind = !keys.includes("daily") ? "daily" : failure && !keys.includes(failure) && keys.length <= MAX_PROBLEMS_A_DAY ? "problem" : undefined;
  const event = kind && telemetryEvent(kind, facts);
  if (!event) return undefined;
  // The day's first event tells the failure it finds too, so that one is not sent again as a problem.
  return { event, sent: { day, keys: [...keys, ...(kind === "daily" ? ["daily"] : []), ...(failure ? [failure] : [])] } };
}

/**
 * Whether anything may be sent now. All of it must hold: there is an address, VS Code's own telemetry switch is on, the
 * extension's setting is on (anything but a real `false` is the default, on), and the notice went up long enough ago.
 */
export function telemetryAllowed(opts: { url: string; vscodeTelemetry: boolean; setting: unknown; noticeAt: unknown; now: number }): boolean {
  return telemetryWanted(opts) && typeof opts.noticeAt === "number" && opts.now - opts.noticeAt >= NOTICE_GRACE_MS;
}

/** The same without the notice: whether there is anything to tell the user about. */
export function telemetryWanted(opts: { url: string; vscodeTelemetry: boolean; setting: unknown }): boolean {
  return opts.url !== "" && opts.vscodeTelemetry && opts.setting !== false;
}

/**
 * Sends one event and says whether the endpoint took it. It never throws and is never tried again: a lost event is
 * lost. A redirect is an error, so an event only ever goes to the address it was given.
 */
export async function sendEvent(url: string, event: TelemetryEvent, fetchImpl: typeof fetch = fetch, timeoutMs = 5000): Promise<boolean> {
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}
