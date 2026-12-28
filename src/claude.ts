// Credential lookup, optional token refresh and the usage API. Deliberately
// free of any `vscode` import so it can be unit-tested with plain node (see test/).

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { homeDir, isNumber, isObject, tmpName } from "./util";

/** The account name the Keychain is asked under, or "" when the system cannot name the user (see `homeDir`): not worth a crash. */
function userName(): string {
  try {
    return process.env.USER || process.env.USERNAME || os.userInfo().username;
  } catch {
    return "";
  }
}

export const CREDS_PATH = path.join(homeDir(), ".claude", ".credentials.json");
const KEYCHAIN_SERVICE = "Claude Code-credentials";
/** Not found through PATH: whoever controls PATH would otherwise choose the program that answers for the Keychain. */
const SECURITY_BIN = "/usr/bin/security";
/** `security` exits with this when the item is not in the Keychain: the one answer that says the login lives elsewhere. */
const SECURITY_ITEM_NOT_FOUND = 44;
const TOKEN_URL = "https://console.anthropic.com/v1/oauth/token";
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const OAUTH_BETA = "oauth-2025-04-20";

/** Runs a command without a shell and resolves with its stdout. */
export type ExecFn = (file: string, args: string[]) => Promise<string>;

const defaultExec: ExecFn = (file, args) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { timeout: 5000, encoding: "utf8", windowsHide: true }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    ),
  );

export interface ClaudeOptions {
  credsPath: string;
  tokenUrl: string;
  usageUrl: string;
  userAgent: string;
  platform: NodeJS.Platform;
  /** Keychain account name Claude Code stores its login under (macOS). */
  username: string;
  exec: ExecFn;
  /** Evaluated on every check so a settings change applies immediately. */
  refreshEnabled: () => boolean;
  /** Resolved lazily: only needed when an expired token is actually refreshed. */
  clientId: () => Promise<string>;
  /** Called when something needs the user's attention (e.g. a refreshed token could not be saved). */
  onWarn: (message: string) => void;
  /** Called with something worth a line in the log but not a warning (e.g. a credentials file made private). */
  onNote: (message: string) => void;
  now: () => number;
}

export function defaultOptions(
  o: Pick<ClaudeOptions, "userAgent" | "refreshEnabled" | "clientId" | "onWarn" | "onNote">,
): ClaudeOptions {
  return {
    credsPath: CREDS_PATH,
    tokenUrl: TOKEN_URL,
    usageUrl: USAGE_URL,
    platform: process.platform,
    username: userName(),
    exec: defaultExec,
    now: Date.now,
    ...o,
  };
}

/**
 * What a test host may set to point the extension at a fake API. `extension.ts` reads them only when VS Code
 * says it is running tests (`ExtensionMode.Test`); an installed extension never looks at them.
 */
export const TEST_ENV = {
  usageUrl: "CLAUDE_LIMITS_METER_TEST_USAGE_URL",
  tokenUrl: "CLAUDE_LIMITS_METER_TEST_TOKEN_URL",
  /** Any non-empty value: never run `security`, so a test on macOS cannot read a real login. */
  noKeychain: "CLAUDE_LIMITS_METER_TEST_NO_KEYCHAIN",
  /** Where a test host's telemetry goes (see telemetry.ts); without it a test host sends none. */
  telemetryUrl: "CLAUDE_LIMITS_METER_TEST_TELEMETRY_URL",
} as const;

/**
 * An http URL on this machine's loopback, or a thrown error. Even in a test host the login can only be sent to
 * a fake API on this machine, so the "only api.anthropic.com" promise holds however the environment is set.
 */
function loopbackUrl(name: string, value: string): string {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    // reported below
  }
  if (!url || url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error(`${name} must be an http URL on 127.0.0.1, localhost or [::1]`);
  }
  return value;
}

/** The options a test host asks for through `TEST_ENV`; none when it asks for nothing. Throws on a URL that is not loopback. */
export function testOverrides(env: NodeJS.ProcessEnv): Partial<Pick<ClaudeOptions, "usageUrl" | "tokenUrl" | "exec">> {
  const out: Partial<Pick<ClaudeOptions, "usageUrl" | "tokenUrl" | "exec">> = {};
  const usage = env[TEST_ENV.usageUrl];
  const token = env[TEST_ENV.tokenUrl];
  if (usage) out.usageUrl = loopbackUrl(TEST_ENV.usageUrl, usage);
  if (token) out.tokenUrl = loopbackUrl(TEST_ENV.tokenUrl, token);
  // "Switched off" reads as a Keychain that holds no login (exit 44), as on a Mac with no Claude Code item, so that a test on
  // macOS reads and renews its fake file login like any other platform; any other failure would mean "could not ask".
  if (env[TEST_ENV.noKeychain]) {
    out.exec = () => Promise.reject(Object.assign(new Error("the Keychain is switched off in tests"), { code: SECURITY_ITEM_NOT_FOUND }));
  }
  return out;
}

/** The address a test host's telemetry goes to, or "" for none. Loopback only, like the rest: it throws on any other. */
export function testTelemetryUrl(env: NodeJS.ProcessEnv): string {
  const url = env[TEST_ENV.telemetryUrl];
  return url ? loopbackUrl(TEST_ENV.telemetryUrl, url) : "";
}

interface OAuthCreds {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number; // epoch ms
}

export interface UsageAnswerWindow {
  utilization?: number;
  resets_at?: string | null;
}

/** The usage endpoint's answer, as far as it is read here (breakdown.ts reads the rest). */
export interface UsageAnswer {
  five_hour?: UsageAnswerWindow;
  seven_day?: UsageAnswerWindow;
}

/** Where a look for the login found it; `unsure` is none found where one may be all the same (see `TokenResult`). */
export type LoginSeen = "keychain" | "file" | "none" | "unsure";

export type TokenResult =
  | { kind: "ok"; token: string }
  /**
   * No Claude Code login found on this machine. `unsure` when one may be there all the same: the macOS Keychain did not
   * answer (locked, denied, timed out), or the credentials file is there and could not be read (held open, caught
   * half-written). Nothing kept for the login is thrown away on such an answer.
   */
  | { kind: "none"; unsure?: true }
  /** A login exists but its access token has expired and we may not (or cannot) renew it. */
  | { kind: "expired" };

/** An error whose message this code wrote itself, with nothing from outside in it: fit to show as it is. */
export class SafeError extends Error {}

/**
 * HTTP failure. Carries only the status (and the server's retry hint), never the response body (could echo
 * tokens).
 */
export class HttpError extends SafeError {
  constructor(
    readonly status: number,
    what: string,
    /** How long the server asked us to wait (Retry-After), clamped, in milliseconds. */
    readonly retryAfterMs?: number,
  ) {
    super(`${what}: HTTP ${status}`);
  }
}

/**
 * An answer that is not the shape the API documents (not JSON, or fields missing). The message is fixed: the
 * parser's own message quotes the start of the body, which must never reach the screen or the log.
 */
export class BadResponseError extends SafeError {
  constructor(what: string) {
    super(`${what}: unexpected response`);
  }
}

/** After the token endpoint refuses a refresh token, how long before the same token is sent again. */
const REFRESH_RETRY_MS = 5 * 60_000;
/** The longest lifetime a renewed access token may claim: a year is far above any real one and far below overflow. */
const MAX_EXPIRES_IN_S = 365 * 24 * 60 * 60;

/** A Retry-After shorter than this is not a hint: the usage endpoint answers `Retry-After: 0` to every 429. */
const RETRY_AFTER_MIN_MS = 5_000;
const RETRY_AFTER_MAX_MS = 60 * 60_000;

/**
 * The Retry-After header as milliseconds: either a number of seconds or an HTTP date. `undefined` for anything else
 * and for a wait below `RETRY_AFTER_MIN_MS` (`0`, a date already past): the caller then backs off on its own, which
 * a literal zero would have turned into asking again at the next tick. A value that is too large is clamped, so an
 * odd header cannot park the bar for a day.
 */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  let ms: number;
  if (/^\d+$/.test(v)) {
    ms = Number(v) * 1000;
  } else {
    const date = Date.parse(v);
    if (Number.isNaN(date)) return undefined;
    ms = date - now;
  }
  if (ms < RETRY_AFTER_MIN_MS) return undefined;
  return Math.min(ms, RETRY_AFTER_MAX_MS);
}

// ── reading credentials ──────────────────────────────────────────────────────

/** A bearer token is printable ASCII without a space: nothing else can be sent in a header, and Anthropic does not issue one. */
const TOKEN_RE = /^[\x21-\x7e]+$/;

function parseCreds(text: string): OAuthCreds | undefined {
  try {
    const creds = JSON.parse(text)?.claudeAiOauth;
    if (!creds || typeof creds !== "object") return undefined;
    // A malformed access token is no token (the login then reads as expired). Handing it to fetch would make fetch throw an
    // error that quotes the value, and that error is shown in the tooltip and written to the log.
    if (typeof creds.accessToken !== "string" || !TOKEN_RE.test(creds.accessToken)) return { ...creds, accessToken: undefined };
    return creds;
  } catch {
    return undefined;
  }
}

/** `security -w` prints the secret hex-encoded when it contains characters it considers unprintable. */
function decodeKeychainOutput(out: string): string {
  return /^(?:[0-9a-fA-F]{2})+$/.test(out) ? Buffer.from(out, "hex").toString("utf8") : out;
}

/** The two ways of asking `security` for the login: under the user's account name, then under any (it may differ from $USER). */
type KeychainQuery = "account" | "anyAccount";

/**
 * The login the Keychain holds, or `absent` when `security` said, for every query, that it holds none (and not that it failed).
 * `first` is the query to try first (the one that found the login last time, so a check usually starts one process, not two);
 * `found` says which query found it. `wasAbsent` says it held none last time: then one process asks whether that is still
 * so, under any account, since what no account holds the user's own does not hold either. Only once it holds one again are
 * the queries run in their order, so the user's own item still comes first.
 */
async function readKeychain(
  opts: ClaudeOptions,
  first: KeychainQuery,
  wasAbsent: boolean,
): Promise<{ creds?: OAuthCreds; absent: boolean; found?: KeychainQuery }> {
  const queries: Record<KeychainQuery, string[]> = {
    account: ["find-generic-password", "-a", opts.username, "-s", KEYCHAIN_SERVICE, "-w"],
    anyAccount: ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
  };
  if (wasAbsent) {
    const stillAbsent = await opts.exec(SECURITY_BIN, queries.anyAccount).then(
      () => false,
      (e: unknown) => (e as { code?: unknown }).code === SECURITY_ITEM_NOT_FOUND,
    );
    if (stillAbsent) return { absent: true };
  }
  const order: KeychainQuery[] = first === "account" ? ["account", "anyAccount"] : ["anyAccount", "account"];
  let absent = true;
  for (const query of order) {
    try {
      const creds = parseCreds(decodeKeychainOutput((await opts.exec(SECURITY_BIN, queries[query])).trim()));
      if (creds) return { creds, absent: false, found: query };
      absent = false; // an item that could not be read is not an item that is not there
    } catch (e) {
      // missing item, access denied, a timeout, a locked Keychain: try the next form, then fall back to the file
      if ((e as { code?: unknown }).code !== SECURITY_ITEM_NOT_FOUND) absent = false;
    }
  }
  return { absent };
}

/**
 * The login the file holds. `unreadable` when the file is there and could not be read as JSON (no permission, held open
 * on Windows, caught half-written): that is not a file with no login in it, which only a missing file or one that parses
 * without a login is.
 */
async function readCredsFile(opts: ClaudeOptions): Promise<{ creds?: OAuthCreds; unreadable?: true }> {
  let text: string;
  try {
    text = await fs.readFile(opts.credsPath, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException | undefined)?.code === "ENOENT" ? {} : { unreadable: true };
  }
  const creds = parseCreds(text);
  if (creds) return { creds };
  try {
    JSON.parse(text);
    return {};
  } catch {
    return { unreadable: true };
  }
}

// ── client ───────────────────────────────────────────────────────────────────

export class ClaudeClient {
  /**
   * A refreshed login we could not write to disk. Newer than the file, so it wins over it, for as long as the file is the
   * one it was renewed from: `base` is the refresh token the file held, and a file that holds another (a logout and a new
   * login, another account, Claude Code's own renewal) is not ours to override.
   */
  private unsaved?: { creds: OAuthCreds; base?: string };
  /** The server said no to this refresh token: ask again only after `until`, or when the login holds another token. */
  private refreshFailure?: { until: number; error: HttpError; token: string };
  /** The Keychain query that found the login last, tried first next time (macOS). */
  private keychainQuery: KeychainQuery = "account";
  /** The Keychain held no login last time (macOS with a file login, or none): one process asks again, not two. */
  private keychainAbsent = false;
  private seen?: LoginSeen;

  constructor(private readonly opts: ClaudeOptions) {}

  private isFresh(c: OAuthCreds): c is OAuthCreds & { accessToken: string } {
    return !!c.accessToken && this.opts.now() < (c.expiresAt ?? 0) - 60_000;
  }

  /**
   * macOS keeps Claude Code's login in the Keychain; everywhere else (and as a fallback) it is a file. `fileIsTheLogin` is
   * false for a file read only because the Keychain failed to answer: that file may be a stale copy of the login the
   * Keychain still holds, and renewing it would rotate a refresh token Claude Code is relying on. With no login found,
   * `unsure` says that one may be there all the same: the Keychain did not answer, or the file could not be read.
   */
  private async load(): Promise<{ creds: OAuthCreds; fileIsTheLogin: boolean } | { creds?: undefined; unsure: boolean }> {
    let keychainAbsent = true;
    if (this.opts.platform === "darwin") {
      const keychain = await readKeychain(this.opts, this.keychainQuery, this.keychainAbsent);
      this.keychainAbsent = keychain.absent;
      if (keychain.found) this.keychainQuery = keychain.found;
      if (keychain.creds) {
        this.seen = "keychain";
        return { creds: keychain.creds, fileIsTheLogin: false };
      }
      keychainAbsent = keychain.absent;
    }
    const file = await readCredsFile(this.opts);
    const unsure = !keychainAbsent || !!file.unreadable;
    this.seen = file.creds ? "file" : unsure ? "unsure" : "none";
    return file.creds ? { creds: file.creds, fileIsTheLogin: keychainAbsent } : { unsure };
  }

  /** Where the login was found the last time it was read, for the problem report: a place, never the login. */
  get loginSeen(): LoginSeen | undefined {
    return this.seen;
  }

  /**
   * The access token the login holds right now, if it is still good. It reads the login and nothing else: no renewal, no
   * request. For a window that is not checking, to tell that the login it shows was renewed (see `followShared` in state.ts).
   */
  async peekToken(): Promise<string | undefined> {
    const { creds } = await this.load();
    return creds && this.isFresh(creds) ? creds.accessToken : undefined;
  }

  /**
   * A usable access token. The login is re-read on every call, so a token that Claude Code
   * has refreshed in the meantime is picked up without doing anything here.
   *
   * Refreshing ourselves is opt-in and only ever done for a login stored in a file: refresh
   * tokens rotate, and we will not write to the macOS Keychain, so refreshing there would
   * invalidate the copy Claude Code holds. Throws when a permitted refresh fails.
   */
  async getToken(): Promise<TokenResult> {
    const loaded = await this.load();
    // A login that was logged out or replaced since the renewal we could not save is not the login we renewed.
    if (this.unsaved && (!loaded.creds || loaded.creds.refreshToken !== this.unsaved.base)) this.unsaved = undefined;
    if (!loaded.creds) return loaded.unsure ? { kind: "none", unsure: true } : { kind: "none" };
    /** The renewal we could not save, while it is still newer than what the login holds. */
    const unsaved = this.unsaved && (this.unsaved.creds.expiresAt ?? 0) > (loaded.creds.expiresAt ?? 0) ? this.unsaved : undefined;
    const creds = unsaved?.creds ?? loaded.creds;
    if (this.isFresh(creds)) return { kind: "ok", token: creds.accessToken };

    if (!creds.refreshToken || !loaded.fileIsTheLogin || !this.opts.refreshEnabled()) return { kind: "expired" };

    // A refresh token the server has refused is not sent again for a while: it would be refused again, and each attempt
    // puts the token in another request.
    const failed = this.refreshFailure;
    if (failed && failed.token === creds.refreshToken && this.opts.now() < failed.until) throw failed.error;

    const base = unsaved ? unsaved.base : creds.refreshToken;
    try {
      const data = await this.refresh(creds.refreshToken);
      const next: OAuthCreds = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token ?? creds.refreshToken,
        expiresAt: this.opts.now() + data.expires_in * 1000,
      };
      this.refreshFailure = undefined;
      if ((await this.persist(next, base)) === "superseded") {
        // Another process saved a login while ours was being renewed. Theirs is on disk and is not ours to overwrite.
        const latest = (await readCredsFile(this.opts)).creds;
        if (latest && this.isFresh(latest)) {
          this.unsaved = undefined;
          return { kind: "ok", token: latest.accessToken };
        }
        this.unsaved = { creds: next, base: latest?.refreshToken }; // theirs is no use: ours stays in memory
      }
      return { kind: "ok", token: data.access_token };
    } catch (e) {
      // Refresh tokens rotate: Claude Code or another VS Code window may have just refreshed
      // and invalidated ours. If the file now holds a fresh token, use it.
      const latest = (await readCredsFile(this.opts)).creds;
      if (latest && this.isFresh(latest)) return { kind: "ok", token: latest.accessToken };
      // The server answered no (a network failure is worth retrying at once: nothing was received).
      if (e instanceof HttpError) this.refreshFailure = { until: this.opts.now() + REFRESH_RETRY_MS, error: e, token: creds.refreshToken };
      throw e;
    }
  }

  private async refresh(refreshToken: string) {
    const what = "Token refresh failed";
    const res = await fetch(this.opts.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": this.opts.userAgent },
      body: JSON.stringify({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: await this.opts.clientId(),
      }),
      // Never follow a redirect: a 307/308 would send this body, the refresh token, to whatever host it names.
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new HttpError(res.status, what); // a redirect is not ok either
    const data = await readJson(res, what);
    if (!isTokenResponse(data)) throw new BadResponseError(what);
    return data;
  }

  /**
   * Write the refreshed login back so Claude Code itself benefits too. Never throws. `base` is the refresh token the file
   * held when the renewal started: a file that holds another by the time of the write was changed by someone else, and is
   * left alone ("superseded").
   */
  private async persist(next: OAuthCreds, base: string | undefined): Promise<"saved" | "superseded"> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const outcome = await writeCreds(this.opts, next, base);
        if (outcome === "superseded") return outcome;
        this.unsaved = undefined;
        return outcome;
      } catch {
        if (attempt === 0) await new Promise((r) => setTimeout(r, 300));
      }
    }
    // The old refresh token is now dead, so keep the new one in memory rather than lose it.
    this.unsaved = { creds: next, base };
    this.opts.onWarn(
      `Refreshed the Claude login but could not save it to ${this.opts.credsPath}. ` +
        "Claude Code may ask you to sign in again.",
    );
    return "saved"; // nothing was overwritten; the login is kept in memory
  }

  async fetchUsage(token: string): Promise<UsageAnswer> {
    const res = await fetch(this.opts.usageUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        "anthropic-beta": OAUTH_BETA,
        "User-Agent": this.opts.userAgent,
        Accept: "application/json",
      },
      redirect: "manual", // see refresh(): the answer to a redirect is an error, not a second request
      signal: AbortSignal.timeout(10_000),
    });
    const what = "Usage fetch failed";
    if (!res.ok) throw new HttpError(res.status, what, parseRetryAfter(res.headers.get("retry-after")));
    const data = await readJson(res, what);
    // `{}` is not a reading of 0%: an answer with neither window in it is not the usage answer.
    if (!isObject(data) || (!("five_hour" in data) && !("seven_day" in data))) throw new BadResponseError(what);
    return data as UsageAnswer;
  }
}

/** The body as JSON, or a `BadResponseError` that says nothing about what the body was. */
async function readJson(res: Response, what: string): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new BadResponseError(what);
  }
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

/** What the token endpoint must have answered before anything of it is written over the login on disk. */
function isTokenResponse(t: unknown): t is TokenResponse {
  if (!isObject(t)) return false;
  return (
    typeof t.access_token === "string" &&
    TOKEN_RE.test(t.access_token) &&
    isNumber(t.expires_in) &&
    t.expires_in > 0 &&
    t.expires_in <= MAX_EXPIRES_IN_S &&
    (t.refresh_token === undefined || (typeof t.refresh_token === "string" && t.refresh_token !== ""))
  );
}

/**
 * Write `next` over the login in the credentials file, as long as the file is still the one the renewal started from.
 * Claude Code, another window or another tool may have saved a login while the renewal was in flight, and a rotating
 * refresh token overwritten by an older one signs someone out: the file's refresh token must still be `expected`, and the
 * file must not have changed between being read and being replaced. Otherwise nothing is written ("superseded").
 */
async function writeCreds(opts: ClaudeOptions, next: OAuthCreds, expected: string | undefined): Promise<"saved" | "superseded"> {
  // Follow a symlinked credentials file (dotfile setups) instead of replacing the link.
  const target = await fs.realpath(opts.credsPath);
  const before = await fs.stat(target);
  const raw = JSON.parse(await fs.readFile(target, "utf8"));
  if (expected !== undefined && raw.claudeAiOauth?.refreshToken !== expected) return "superseded";
  raw.claudeAiOauth = { ...raw.claudeAiOauth, ...next };
  // The file holds tokens: group and others get nothing, whatever it was before (Claude Code creates it as 0600). No-op on Windows.
  const mode = before.mode & 0o700;
  const wasMode = before.mode & 0o777;
  // Write-then-rename so Claude Code never reads a half-written file. The temporary name is not guessable and the file is
  // created exclusively ("wx"), so nobody can plant a file or a link there for the write to land in, and it is flushed to
  // disk before the rename so a crash cannot leave an empty login behind.
  const tmp = tmpName(target);
  let handle: FileHandle | undefined;
  try {
    handle = await fs.open(tmp, "wx", mode);
    await handle.writeFile(JSON.stringify(raw, null, 2));
    await handle.sync();
    await handle.close();
    handle = undefined;
    const now = await fs.stat(target);
    if (now.mtimeMs !== before.mtimeMs || now.size !== before.size || now.ino !== before.ino) {
      await fs.rm(tmp, { force: true }); // saved by someone else since it was read
      return "superseded";
    }
    await fs.rename(tmp, target);
  } catch (e) {
    await handle?.close().catch(() => {});
    await fs.rm(tmp, { force: true });
    throw e;
  }
  if (opts.platform !== "win32" && wasMode !== mode) {
    opts.onNote(`Made ${opts.credsPath} readable by you only (it was mode ${wasMode.toString(8)}): it holds your Claude tokens.`);
  }
  return "saved";
}

/**
 * Claude Code's bundle holds several OAuth configurations next to each other: the production one, a local-development one and
 * a design client, in an order the bundler decides. Each looks like `CLIENT_ID:"<uuid>",DESIGN_CLIENT_ID:"<uuid>",
 * OAUTH_FILE_SUFFIX:"<suffix>",...`, and only the production one has an empty suffix (a local or custom one has `-local-oauth`
 * or similar). A refresh token must be presented under the client id it was issued to, so a configuration with a suffix is
 * skipped, and so is a `DESIGN_CLIENT_ID`, which ends in the same text.
 */
const CLIENT_ID_CONFIG = /(?<![A-Za-z0-9_])CLIENT_ID:"([0-9a-f-]{36})"([^}]{0,600})/g;

/**
 * Where Claude Code may be installed, newest first: the folder VS Code reports (`known`), then every
 * `anthropic.claude-code-<version>` folder among the installed extensions in `extensionsDir`, which also finds one VS Code
 * hides from the API. Each folder once.
 */
export async function claudeCodeDirs(extensionsDir: string, known?: string): Promise<string[]> {
  let siblings: string[] = [];
  try {
    siblings = (await fs.readdir(extensionsDir))
      .filter((d) => d.startsWith("anthropic.claude-code-"))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((d) => path.join(extensionsDir, d));
  } catch {
    // not readable: only the one VS Code knows of
  }
  return [...new Set(known ? [known, ...siblings] : siblings)];
}

/**
 * `findClientId` over `claudeCodeDirs`, remembered: the bundle is several MB, and renewal may be tried every minute while
 * it keeps failing. It is read again only when the installed folders change, which an update of Claude Code does (the
 * folder is named after the version). An answer of "not found" is remembered the same way.
 */
export function clientIdLookup(): (extensionsDir: string, known?: string) => Promise<string | undefined> {
  let last: { key: string; id: Promise<string | undefined> } | undefined;
  return async (extensionsDir, known) => {
    const dirs = await claudeCodeDirs(extensionsDir, known);
    const key = JSON.stringify(dirs);
    if (last?.key !== key) last = { key, id: findClientId(dirs) };
    return last.id;
  };
}

/** Find the production OAuth client id Claude Code ships with, in the given extension directories. */
export async function findClientId(extensionDirs: string[]): Promise<string | undefined> {
  for (const dir of extensionDirs) {
    try {
      const js = await fs.readFile(path.join(dir, "extension.js"), "utf8");
      for (const m of js.matchAll(CLIENT_ID_CONFIG)) {
        const suffix = /OAUTH_FILE_SUFFIX:"([^"]*)"/.exec(m[2]);
        // A copy: a match is a slice of the text it was found in, and keeping it would keep the whole bundle in memory.
        if (!suffix || suffix[1] === "") return Buffer.from(m[1]).toString();
      }
    } catch {
      // not there, try the next one
    }
  }
  return undefined;
}
