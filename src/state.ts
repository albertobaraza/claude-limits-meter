// What the status bar is showing and how one check turns the previous state into the next.
// Free of any `vscode` import, so it is unit-tested with plain node.

import { breakdownOf, type Breakdown } from "./breakdown";
import { HttpError, SafeError, type ClaudeClient } from "./claude";
import { addReading, carriedOver, maxGapMs } from "./history";
import { loginId, type SharedRecord, type SharedStore } from "./shared";
import { isNumber } from "./util";

export interface Snapshot {
  fiveHour: number;
  fiveHourReset?: string | null;
  sevenDay: number;
  sevenDayReset?: string | null;
  /** When (epoch ms) this reading was taken, so the tooltip and menu can say how old the numbers are. */
  checkedAt: number;
  /** What Claude said about the week beyond its total (limits by model, usage by product), when it said anything. */
  breakdown?: Breakdown;
}

/**
 * What the status bar is showing. Each status carries what it needs and nothing else, so a reader never guards against a
 * combination that cannot happen.
 *
 * `snapshot` is the last good reading, kept across failures so the tooltip can still show it. `login` is the fingerprint
 * (`loginId`) of the login the state, and with it the reading, was read for: set by a check that ran with `sharing` and got
 * as far as a usable token, and kept from the state before by one that did not (an expired token, a renewal that failed).
 * It is how `adoptShared` finds this login's record without reading the credentials again, and how the next check tells
 * that the reading it was handed is another token's.
 */
export type State =
  | { status: "loading"; snapshot?: undefined; login?: undefined }
  /** No Claude Code login on this machine: whatever was read was for a login that is gone. */
  | { status: "noCreds"; snapshot?: undefined; login?: undefined }
  /** A fresh reading. */
  | { status: "ok"; snapshot: Snapshot; login?: string }
  /** A login whose token expired and has not been renewed. */
  | { status: "expired"; snapshot?: Snapshot; login?: string }
  /** Claude answered 429: no request before `retryAt` (epoch ms); `rateLimitStreak` 429s in a row double the wait. */
  | { status: "rateLimited"; snapshot?: Snapshot; retryAt: number; rateLimitStreak: number; login?: string }
  | { status: "error"; error: string; snapshot?: Snapshot; login?: string };

export type Status = State["status"];

/** The states a check can tag with the login it is for (see `State`). */
type TaggableState = Extract<State, { status: "ok" | "expired" | "rateLimited" | "error" }>;

export const INITIAL_STATE: State = { status: "loading" };

/** The wait after a first 429 with no Retry-After; it doubles on every further one, up to the maximum. */
export const DEFAULT_BACKOFF_MS = 2 * 60_000;
export const MAX_BACKOFF_MS = 30 * 60_000;

/** One check a minute at most: Claude's usage endpoint answers 429 to anything faster for long. */
const MIN_POLL_SECONDS = 60;
const DEFAULT_POLL_SECONDS = 60;
/** A day: far above any useful interval, and far below the longest delay a timer can hold. */
export const MAX_POLL_SECONDS = 24 * 60 * 60;
/** `setTimeout` runs a delay above this (2^31-1 ms, about 24.8 days) after 1 ms instead. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The delay between checks from the `pollIntervalSeconds` setting, between 60 s and a day. Anything but a finite number
 * (a string in a hand-edited settings file) is the default. Both ends matter: `Math.max(60, "abc")` is NaN and a delay above
 * `MAX_TIMER_MS` is replaced by 1 ms, and either one makes the timer fire at once, over and over, which also turns the wait
 * after a 429 into nothing, so the extension would ask the API as fast as it answers.
 */
export function pollIntervalMs(seconds: unknown): number {
  const n = isNumber(seconds) ? seconds : DEFAULT_POLL_SECONDS;
  return Math.min(MAX_POLL_SECONDS, Math.max(MIN_POLL_SECONDS, n)) * 1000;
}

/** The parts of `WorkspaceConfiguration.inspect()` used below, so this file needs no `vscode` import. */
export interface SettingInspection<T> {
  defaultValue?: T;
  globalValue?: T;
  workspaceValue?: T;
  workspaceFolderValue?: T;
}

/**
 * A setting only the user may set: the User-settings value, else the default, else `fallback`. A value that came from
 * the workspace is never used, because a repository's `.vscode/settings.json` is written by whoever wrote the repository.
 * `ignoredWorkspaceValue` says one was there, so the caller can log that it was not used.
 */
export function userSetting<T>(
  info: SettingInspection<T> | undefined,
  fallback: T,
): { value: T; ignoredWorkspaceValue: boolean } {
  return {
    value: info?.globalValue ?? info?.defaultValue ?? fallback,
    ignoredWorkspaceValue: info?.workspaceValue !== undefined || info?.workspaceFolderValue !== undefined,
  };
}

/**
 * Whether the timer checks at this tick. A window nobody is looking at does not, unless the user asked for it
 * (`checkWhenUnfocused`): the bar then keeps up while VS Code is in the background, at the price of its requests. Only a
 * real `true` switches it on (a hand-edited string "false" does not).
 */
export function timerChecks(focused: boolean, whenUnfocused: unknown): boolean {
  return focused || whenUnfocused === true;
}

/** The time (epoch ms) before which no request may be sent, or 0 when we are not rate limited. */
export function retryAt(state: State): number {
  return state.status === "rateLimited" ? state.retryAt : 0;
}

/** How long the timer waits before the next automatic check: the interval, or longer while rate limited. */
export function nextPollDelay(state: State, intervalMs: number, now = Date.now()): number {
  return Math.min(MAX_TIMER_MS, Math.max(intervalMs, retryAt(state) - now));
}

/**
 * How far apart from the last check each kind of asking keeps its own checks, from that check's end. The same gap is how old
 * a reading another window took may be and still be shown instead of asking: whoever asks gets a reading no older than it.
 * The timer, and a window coming back into focus, keep the interval (the setting) and are not listed.
 */
export const CHECK_GAP_MS = {
  /** The user clicked Refresh Now: clicking over and over must not hammer the API, so a reading this new is shown again. */
  refresh: 10_000,
  /** A program through the command line (see export.ts) can ask far more often than a person clicks: the timer's pace. */
  request: MIN_POLL_SECONDS * 1000,
} as const;

/**
 * How long a window waits before its first check. Windows that start together (a restored session, every extension host
 * restarting after an update) would each read the shared file before any of them had written a reading, and each ask the
 * API in the same second. The focused one asks at once; the others give it time to answer, and then find its reading in
 * the file instead of asking. Spread out, so that with no window focused the first of them does the same for the rest.
 */
export function firstCheckDelayMs(focused: boolean, random: () => number = Math.random): number {
  return focused ? 0 : 1500 + Math.floor(random() * 1500);
}

/**
 * The earliest time (epoch ms) a check `gapMs` after the last one (over at `lastCheckAt`) may reach the API: never in a wait.
 * Counted from the last check's end, which is after its reading was taken: counted from its start, a check allowed a moment
 * later would find that very reading still new enough to show again, and ask nothing.
 */
export function checkAllowedAt(state: State, lastCheckAt: number, gapMs: number): number {
  return Math.max(lastCheckAt + gapMs, retryAt(state));
}

/** An errno or TLS code such as ECONNREFUSED, ENOTFOUND, UND_ERR_CONNECT_TIMEOUT or CERT_HAS_EXPIRED. */
const ERROR_CODE = /^[A-Z][A-Z0-9_]{2,40}$/;

function errorCode(e: Error): string | undefined {
  const cause = (e as { cause?: { code?: unknown; errors?: unknown } }).cause;
  const nested = Array.isArray(cause?.errors) ? cause.errors.map((x) => (x as { code?: unknown } | undefined)?.code) : [];
  return [(e as { code?: unknown }).code, cause?.code, ...nested].find((c): c is string => typeof c === "string" && ERROR_CODE.test(c));
}

/**
 * The text an error becomes on screen and in the log. Our own errors (`SafeError`: a status code, a fixed message) as they are;
 * a network failure by its code; anything else by its class alone. The message of any other error is somebody else's text, and
 * a library is free to quote what it was given in it (fetch does, for a header value), so it is never shown.
 */
export function describeError(e: unknown): string {
  if (e instanceof SafeError) return e.message;
  if (!(e instanceof Error)) return "Unexpected error";
  if (e.name === "TimeoutError" || e.name === "AbortError") return "Request timed out";
  if (e.message === "fetch failed") {
    const code = errorCode(e);
    return code ? `Network error (${code})` : "Network error";
  }
  return `Unexpected error (${/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(e.name) ? e.name : "Error"})`;
}

/** How the other windows of this machine take part in a check (see shared.ts). */
export interface Sharing {
  store: SharedStore;
  /** A reading another window took less than this long ago is shown as it is, instead of asking the API again. */
  reuseWithinMs: number;
  /**
   * The timer's interval. A reading this request takes goes into the charts' history (see history.ts), and one taken
   * longer than `maxGapMs` of it after the one before is drawn after a gap.
   */
  intervalMs: number;
}

/**
 * The longest wait anybody writes to the shared file: an hour is the most a Retry-After is taken for (`RETRY_AFTER_MAX_MS` in
 * claude.ts), and the backoff stops at half that. A longer one is a corrupt file, or a clock that was wrong when it was
 * written, and is not believed at all. Cutting it to an hour would not do: the file stays as it is, so every check would
 * find the same far-off end and wait another hour, and the bar would never ask again.
 */
const MAX_SHARED_WAIT_MS = 60 * 60_000;

/**
 * What a record from the shared file can be trusted for at `at`: the end of a 429 wait that is not over yet (and not longer
 * than `MAX_SHARED_WAIT_MS`), and when its reading was taken, unless that is in the future (a clock that went back).
 */
function trusted(other: SharedRecord, at: number): { waitUntil?: number; takenAt?: number } {
  const wait = other.rateLimit ? other.rateLimit.retryAt - at : 0;
  const taken = other.snapshot?.checkedAt;
  return {
    waitUntil: other.rateLimit && wait > 0 && wait <= MAX_SHARED_WAIT_MS ? other.rateLimit.retryAt : undefined,
    takenAt: taken !== undefined && taken <= at ? taken : undefined,
  };
}

/** The newer of two readings. */
const newest = (a?: Snapshot, b?: Snapshot): Snapshot | undefined => (a && b && b.checkedAt > a.checkedAt ? b : (a ?? b));

/**
 * What another window already found out, as the state of this one, when that makes a request pointless: it is rate
 * limited and the wait is not over, or it took a reading no longer ago than `reuseWithinMs`. `undefined` otherwise.
 */
function fromOtherWindow(
  other: SharedRecord,
  snapshot: Snapshot | undefined,
  at: number,
  reuseWithinMs: number,
  log: (message: string) => void,
): TaggableState | undefined {
  const { waitUntil, takenAt } = trusted(other, at);
  if (other.rateLimit) {
    if (waitUntil === undefined) return undefined; // the wait is over: ask again, and a further 429 goes on counting
    log(`Not asking: another window was rate limited, ${Math.ceil((waitUntil - at) / 1000)}s of its wait left`);
    return { status: "rateLimited", snapshot, retryAt: waitUntil, rateLimitStreak: other.rateLimit.streak };
  }
  if (!other.snapshot || takenAt === undefined || at - takenAt >= reuseWithinMs) return undefined; // none, or too old to reuse
  log(`Not asking: another window took this reading ${Math.round((at - takenAt) / 1000)}s ago`);
  return { status: "ok", snapshot: snapshot ?? other.snapshot };
}

/**
 * What another window left in the shared file, as the next state of a window that is not checking right now: a 429 wait
 * this one does not know of yet, or a reading newer than the one it shows. `undefined` when there is nothing new, and always
 * for a window with no login to look the record up by (none, or not read yet) or whose token has expired. This is how a
 * window that is not focused, and so does not check, keeps showing what the others found out; it never asks the API.
 *
 * `login` is the login `other` was read for. It is the state's own unless the token changed since (see `followShared`):
 * then the reading on screen may be another account's, and is not kept, as in a check.
 */
export function adoptShared(
  state: State,
  other: SharedRecord,
  at: number,
  log: (message: string) => void = () => {},
  login = state.login,
): State | undefined {
  if (!login) return undefined; // loading, no login, or read without sharing
  const sameToken = login === state.login;
  if (state.status === "expired" && sameToken) return undefined; // whatever was read with it, the token is no good now
  const shown = sameToken ? state.snapshot : undefined;

  const { waitUntil, takenAt } = trusted(other, at);
  if (other.rateLimit) {
    if (waitUntil === undefined) return undefined; // over: this window's own timer asks again
    const snapshot = newest(shown, other.snapshot);
    if (sameToken && state.status === "rateLimited" && state.retryAt === waitUntil && shown === snapshot) return undefined; // our own, or known
    log(`Another window was rate limited, ${Math.ceil((waitUntil - at) / 1000)}s of its wait left`);
    return { status: "rateLimited", login, snapshot, retryAt: waitUntil, rateLimitStreak: other.rateLimit.streak };
  }

  if (!other.snapshot || takenAt === undefined) return undefined; // none, or from a clock gone back
  if (shown && takenAt <= shown.checkedAt) return undefined; // not newer than what is on screen
  log(`Another window took a newer reading ${Math.round((at - takenAt) / 1000)}s ago`);
  return { status: "ok", login, snapshot: other.snapshot };
}

/**
 * `adoptShared`, for a window that was told the shared file changed: it finds the record first. Under the login the state
 * was read for, usually. When the file holds none for it, the login is looked at again (read, never renewed, and nothing is
 * asked): Claude Code renews its token every few hours, the window that checks next writes under the new one, and a window
 * that only follows would otherwise go on showing its last reading until somebody focused it.
 */
export async function followShared(
  client: Pick<ClaudeClient, "peekToken">,
  state: State,
  store: SharedStore,
  now: () => number = Date.now,
  log: (message: string) => void = () => {},
): Promise<State | undefined> {
  if (!state.login) return undefined;
  const own = await store.read(state.login);
  if (own) return adoptShared(state, own, now(), log);
  const token = await client.peekToken();
  const login = token === undefined ? state.login : loginId(token);
  if (login === state.login) return undefined;
  const other = await store.read(login);
  return other && adoptShared(state, other, now(), log, login);
}

/**
 * One check. Never throws: a failure becomes the next state. With `sharing`, the other windows of this machine are asked
 * first (nothing is sent while one of them waits out a 429, or has just read the usage) and told after what this request
 * found, so that all of them together ask about as often as one.
 */
export async function check(
  client: Pick<ClaudeClient, "getToken" | "fetchUsage">,
  prev: State,
  log: (message: string) => void = () => {},
  now: () => number = Date.now,
  sharing?: Sharing,
): Promise<State> {
  let snapshot = prev.snapshot;
  let streak = prev.status === "rateLimited" ? prev.rateLimitStreak : 0;
  let login: string | undefined;
  /** What the other windows left in the shared file for this login, read before asking. */
  let other: SharedRecord | undefined;
  /**
   * The state, tagged with the login it is for when the windows share (see `State.login`): this check's, or the one before's
   * while this check has read no token, since the reading it then carries is still that one's.
   */
  const tagged = (state: TaggableState): State => {
    const of = login ?? prev.login;
    return sharing && of ? { ...state, login: of } : state;
  };
  try {
    const result = await client.getToken();
    // The reading belonged to a login that is gone (a logout, or an account that is about to be replaced): not shown any
    // more, and not kept: what the windows share (the reading, the charts' history) goes with it, as the usage file does.
    // Unless the answer is not sure (see `TokenResult`): a Keychain that is locked for a moment must not cost the history.
    if (result.kind === "none") {
      if (!result.unsure) await sharing?.store.clear();
      return { status: "noCreds" };
    }
    if (result.kind === "expired") return tagged({ status: "expired", snapshot });

    login = loginId(result.token);
    // Another token since the last check: another account, or Claude Code renewed this one, and the fingerprint cannot tell
    // which. The reading may be another account's, so it is not shown or shared as this one's (after a renewal, the next
    // reading puts it back). The 429 streak is kept: a longer wait costs nothing, a shorter one risks more 429s.
    if (prev.login && prev.login !== login) snapshot = undefined;
    other = sharing && (await sharing.store.read(login));
    if (sharing && other) {
      snapshot = newest(snapshot, other.snapshot);
      streak = other.rateLimit?.streak ?? 0; // the last request anyone made is the one that counts
      const reused = fromOtherWindow(other, snapshot, now(), sharing.reuseWithinMs, log);
      if (reused) return tagged(reused);
    }

    const data = await client.fetchUsage(result.token);
    const reading: Snapshot = {
      fiveHour: data.five_hour?.utilization ?? 0,
      fiveHourReset: data.five_hour?.resets_at,
      sevenDay: data.seven_day?.utilization ?? 0,
      sevenDayReset: data.seven_day?.resets_at,
      checkedAt: now(),
    };
    const breakdown = breakdownOf(data);
    if (breakdown) reading.breakdown = breakdown;
    if (sharing) {
      // No history under this token: what another one left is carried on where it is plainly these windows (a renewal).
      const before = other?.history ?? carriedOver(other ? other.carried : await sharing.store.left(), reading);
      const history = addReading(before, reading, maxGapMs(sharing.intervalMs));
      await sharing.store.write(login, { snapshot: reading, history });
    }
    return tagged({ status: "ok", snapshot: reading });
  } catch (e) {
    const message = describeError(e);
    log(message);
    // Claude rejected a token that looked valid: same situation as one that is known to have expired.
    if (e instanceof HttpError && e.status === 401) return tagged({ status: "expired", snapshot });
    if (e instanceof HttpError && e.status === 429) {
      // Believe the server's Retry-After; without one (or with a useless one, see parseRetryAfter), back off
      // exponentially so we stop adding to the load.
      streak += 1;
      const wait = e.retryAfterMs ?? Math.min(DEFAULT_BACKOFF_MS * 2 ** (streak - 1), MAX_BACKOFF_MS);
      const until = now() + wait;
      if (login && sharing) {
        // A history another token left is kept aside until a reading says whose it is (see `carriedOver`).
        const carried = other?.history ? undefined : other ? other.carried : await sharing.store.left();
        const record: SharedRecord = { snapshot, rateLimit: { retryAt: until, streak }, history: other?.history };
        await sharing.store.write(login, carried ? { ...record, carried } : record);
      }
      return tagged({ status: "rateLimited", snapshot, retryAt: until, rateLimitStreak: streak });
    }
    return tagged({ status: "error", error: message, snapshot });
  }
}
