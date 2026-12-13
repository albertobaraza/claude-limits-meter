// What the windows of one machine tell each other about the usage endpoint. Every VS Code window runs its own copy of the
// extension, with its own timer and its own idea of whether Claude is rate limiting us; without this they all ask, and a
// window that is switched to ignores the 429 another one just got. Here the last request's outcome (a reading, or a 429
// and when the next request may be sent) is kept in a small file that all of them read before asking and write after.
// Free of any `vscode` import, so it is unit-tested with plain node.
//
// The file lives in the extension's storage folder on the machine that runs the extension, which is the machine that
// holds the Claude login (extensionKind is `workspace`), so every window sharing it shares one login. It is keyed by a
// fingerprint of the access token (`loginId`), so a reading is never shown for another account, and it holds no token.
// Sharing is an optimisation: whatever goes wrong here (no folder, no permission, a corrupt file) reads as "nothing known".

import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { parseBreakdown } from "./breakdown";
import { parseHistory, type History } from "./history";
import type { Snapshot } from "./state";
import { isNumber, isObject, replaceFile } from "./util";

/** What the last request for a login left behind. */
export interface SharedRecord {
  /** The last good reading, by whichever window took it. */
  snapshot?: Snapshot;
  /** Present when the last request was a 429: no request before `retryAt` (epoch ms); `streak` 429s in a row. */
  rateLimit?: { retryAt: number; streak: number };
  /** The readings of the current 5-hour and 7-day windows, for the charts (see history.ts). */
  history?: History;
  /**
   * A history another token left in the file, kept aside while no reading has said whether it is this login's (see
   * `carriedOver` in history.ts): the first request under a renewed token may be a 429. Never drawn.
   */
  carried?: History;
}

/** None of these may throw. */
export interface SharedStore {
  /** The record for this login, or `undefined` when there is none, it is for another login, or it cannot be read. */
  read(login: string): Promise<SharedRecord | undefined>;
  /**
   * The history in the file whatever token it was written under, or `undefined` when there is none. Only for a login that
   * has no record of its own, to carry on from (see `carriedOver`): it may be another account's.
   */
  left(): Promise<History | undefined>;
  /** Replaces the record. A failure is dropped. */
  write(login: string, record: SharedRecord): Promise<void>;
  /** Forgets everything. */
  clear(): Promise<void>;
}

const VERSION = 1;

/**
 * A fingerprint of an access token: the first half of its SHA-256. Enough to tell two logins apart (and a token Claude
 * Code renewed, which then starts from no reading: one extra request), and no way back to the token.
 */
export function loginId(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 32);
}

function parseSnapshot(x: unknown): Snapshot | undefined {
  if (!isObject(x) || !isNumber(x.fiveHour) || !isNumber(x.sevenDay) || !isNumber(x.checkedAt)) return undefined;
  const snapshot: Snapshot = { fiveHour: x.fiveHour, sevenDay: x.sevenDay, checkedAt: x.checkedAt };
  if (typeof x.fiveHourReset === "string" || x.fiveHourReset === null) snapshot.fiveHourReset = x.fiveHourReset;
  if (typeof x.sevenDayReset === "string" || x.sevenDayReset === null) snapshot.sevenDayReset = x.sevenDayReset;
  const breakdown = parseBreakdown(x.breakdown);
  if (breakdown) snapshot.breakdown = breakdown;
  return snapshot;
}

function parseRateLimit(x: unknown): SharedRecord["rateLimit"] {
  if (!isObject(x) || !isNumber(x.retryAt) || !Number.isInteger(x.streak)) return undefined;
  const streak = x.streak as number;
  return streak >= 1 && streak <= 1000 ? { retryAt: x.retryAt, streak } : undefined;
}

/** The record in one JSON file, replaced whole (write-then-rename) so a reader never sees half of one. */
export class FileSharedStore implements SharedStore {
  constructor(private readonly file: string) {}

  /** What the file holds and the login it was written for; `undefined` for no file, or one that is not ours to read. */
  private async load(): Promise<{ login: unknown; record: SharedRecord } | undefined> {
    try {
      const raw: unknown = JSON.parse(await fs.readFile(this.file, "utf8"));
      if (!isObject(raw) || raw.v !== VERSION) return undefined;
      const record: SharedRecord = {};
      const snapshot = parseSnapshot(raw.snapshot);
      if (snapshot) record.snapshot = snapshot;
      const rateLimit = parseRateLimit(raw.rateLimit);
      if (rateLimit) record.rateLimit = rateLimit;
      const history = parseHistory(raw.history);
      if (history) record.history = history;
      const carried = parseHistory(raw.carried);
      if (carried) record.carried = carried;
      return { login: raw.login, record };
    } catch {
      return undefined;
    }
  }

  async read(login: string): Promise<SharedRecord | undefined> {
    const file = await this.load();
    if (file?.login !== login) return undefined;
    const { record } = file;
    return record.snapshot || record.rateLimit || record.history || record.carried ? record : undefined;
  }

  async left(): Promise<History | undefined> {
    const record = (await this.load())?.record;
    return record?.history ?? record?.carried;
  }

  async write(login: string, record: SharedRecord): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 }).catch(() => {});
    const { snapshot, rateLimit, history, carried } = record;
    const body = JSON.stringify({ v: VERSION, login, snapshot, rateLimit, history, carried });
    await replaceFile(this.file, body, 0o600);
  }

  async clear(): Promise<void> {
    await fs.rm(this.file, { force: true }).catch(() => {});
  }
}

/** A burst of events (a rename shows up as two) is one change, and the file is read once it has settled. */
const WATCH_DEBOUNCE_MS = 150;

/**
 * Calls `onChange` when `file` may have changed (the shared file, or the command line's request): a write by any window,
 * this one included. It watches the folder, not
 * the file, because a write replaces the file whole and a watch on the old one would be left on a file nobody reads. Returns the
 * function that stops it. Best effort like the rest: a folder that cannot be created or watched means no calls, and the window
 * is no worse off than before (it sees what the others found out at its next check). `onReady` is called once the watch is
 * in place: a change made before then is not reported, so a caller that cannot miss one looks for itself at that point.
 */
export function watchFile(file: string, onChange: () => void, debounceMs = WATCH_DEBOUNCE_MS, onReady?: () => void): () => void {
  const name = path.basename(file);
  let watcher: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    watcher?.close();
    watcher = undefined;
  };

  void (async () => {
    try {
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      if (stopped) return;
      watcher = watch(path.dirname(file), { persistent: false }, (_event, changed) => {
        if (changed && String(changed) !== name) return; // a temporary file of a write in progress
        clearTimeout(timer);
        timer = setTimeout(onChange, debounceMs);
      });
      watcher.on("error", stop); // e.g. the system's limit of watches: not worth a message
      onReady?.();
    } catch {
      // no folder, no permission: nothing to watch
    }
  })();

  return stop;
}
