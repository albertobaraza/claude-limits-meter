// What the extension leaves for other programs on this machine, when `claudeLimitsMeter.commandLine` is on: a script, or a
// coding agent that wants to know whether there is room before it starts a long job. Three files in one folder: the last
// reading, a request for a fresh one, and a launcher for the command in cli.ts. Beside them, a mark for each VS Code
// window that has the setting on, so that one with it off (another profile, with settings of its own) leaves the folder to
// them instead of removing it. Free of any `vscode` import, so it is
// unit-tested with plain node, and of any import of claude.ts: nothing here, or in the command, can read a login.
//
// It is not the file the windows share (shared.ts). That one lives in VS Code's storage folder, whose path depends on the
// platform and on which VS Code it is, and carries the login's fingerprint. This one is in a place another program can
// find, and holds the reading alone.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Snapshot, Status } from "./state";
import { isNumber, isObject, replaceFile } from "./util";

const FOLDER = "claude-limits-meter";
const USAGE_FILE = "usage.json";
const REQUEST_FILE = "refresh-request";
const CLAIM_FILE = "refresh-request.taken";
/** A claim this old was left by a window that died while taking a request: nobody holds one for more than an instant. */
const STALE_CLAIM_MS = 10_000;
const LAUNCHER_FILE = "claude-limits.cjs";
/** One empty file in it for each extension host that has the setting on, named after its process id. */
const HOLDERS_DIR = "holders";
const PID_NAME = /^[1-9]\d{0,9}$/;
const VERSION = 1;

/**
 * Whether the process with this id is running. Every holder runs on this machine, where the folder is, so the system can
 * say. A process of another user's (`process.kill` refused with EPERM) is not one of ours: its id was reused, so the holder
 * is gone.
 */
export function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false; // 0 and negatives stand for process groups, not a process
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** What decides where the folder is. Passed in so that every platform's rule is tested on any one of them. */
export interface Place {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
}

/**
 * The folder, where each system keeps a program's state: `%LOCALAPPDATA%\claude-limits-meter` on Windows,
 * `~/Library/Application Support/claude-limits-meter` on macOS, and `$XDG_STATE_HOME/claude-limits-meter` (which is
 * `~/.local/state/claude-limits-meter` unless set otherwise) on Linux, WSL and remote hosts. A variable that is not an
 * absolute path is not believed, as the XDG specification asks.
 */
export function stateDir(place: Place = { platform: process.platform, env: process.env, home: os.homedir() }): string {
  const { platform, env, home } = place;
  if (platform === "win32") {
    const p = path.win32;
    const local = env.LOCALAPPDATA;
    return p.join(local && p.isAbsolute(local) ? local : p.join(home, "AppData", "Local"), FOLDER);
  }
  const p = path.posix;
  if (platform === "darwin") return p.join(home, "Library", "Application Support", FOLDER);
  const state = env.XDG_STATE_HOME;
  return p.join(state && p.isAbsolute(state) ? state : p.join(home, ".local", "state"), FOLDER);
}

/** One of the two windows of a reading, as the usage file has it. */
export interface UsageWindow {
  /** 0 to 100, as Claude reports it (it may have decimals). */
  percent: number;
  /** When the window starts again (ISO 8601), or `null` when Claude did not say. */
  resetsAt: string | null;
}

/** The usage file: the last reading and when it was taken. No token, and no fingerprint of one. */
export interface Usage {
  v: typeof VERSION;
  /** ISO 8601, UTC. */
  checkedAt: string;
  fiveHour: UsageWindow;
  sevenDay: UsageWindow;
}

export function toUsage(snapshot: Snapshot): Usage {
  return {
    v: VERSION,
    checkedAt: new Date(snapshot.checkedAt).toISOString(),
    fiveHour: { percent: snapshot.fiveHour, resetsAt: snapshot.fiveHourReset ?? null },
    sevenDay: { percent: snapshot.sevenDay, resetsAt: snapshot.sevenDayReset ?? null },
  };
}

function parseWindow(x: unknown): UsageWindow | undefined {
  if (!isObject(x) || !isNumber(x.percent)) return undefined;
  return { percent: x.percent, resetsAt: typeof x.resetsAt === "string" ? x.resetsAt : null };
}

/** A usage file's content, or `undefined` for anything that is not one: what is read from disk is not trusted. */
export function parseUsage(raw: unknown): Usage | undefined {
  if (!isObject(raw) || raw.v !== VERSION || typeof raw.checkedAt !== "string") return undefined;
  if (Number.isNaN(Date.parse(raw.checkedAt))) return undefined;
  const fiveHour = parseWindow(raw.fiveHour);
  const sevenDay = parseWindow(raw.sevenDay);
  return fiveHour && sevenDay ? { v: VERSION, checkedAt: raw.checkedAt, fiveHour, sevenDay } : undefined;
}

/** What the launcher holds. The path goes in as a JSON string, so no character of it can end the literal. */
export function launcherSource(cliPath: string): string {
  return [
    "#!/usr/bin/env node",
    "// Written by the Claude Limits Meter extension each time it starts, so that this path stays the same from one",
    "// version to the next. It runs the command of the installed version. Deleting it is harmless.",
    `const cli = ${JSON.stringify(cliPath)};`,
    "try {",
    "  require(cli).main();",
    "} catch (e) {",
    "  const gone = e && e.code === \"MODULE_NOT_FOUND\" && String(e.message).includes(cli);",
    "  console.error(gone",
    '    ? "claude-limits: the extension was updated or removed. Open VS Code once and run this again."',
    '    : `claude-limits: the command could not start: ${e && e.message}`);',
    "  process.exitCode = 2;",
    "}",
    "",
  ].join("\n");
}

/**
 * The folder and its three files. Like the shared file, it is best effort: no method throws, and a write that fails is
 * dropped (the reading is still on the status bar). The extension writes the reading and the launcher and takes the
 * requests; the command reads the reading and leaves the requests.
 */
export class UsageExport {
  readonly usageFile: string;
  readonly requestFile: string;
  /** Held by the window taking a request, for as long as it takes to remove it (see `claimRequest`). */
  readonly claimFile: string;
  readonly launcherFile: string;
  /** Where each extension host that has the setting on leaves its mark (see `hold`). */
  readonly holdersDir: string;

  constructor(readonly dir: string) {
    this.usageFile = path.join(dir, USAGE_FILE);
    this.requestFile = path.join(dir, REQUEST_FILE);
    this.claimFile = path.join(dir, CLAIM_FILE);
    this.launcherFile = path.join(dir, LAUNCHER_FILE);
    this.holdersDir = path.join(dir, HOLDERS_DIR);
  }

  private holderFile(pid: number): string {
    return path.join(this.holdersDir, String(pid));
  }

  /**
   * Makes the folder, for the user alone, and throws for one that is not a real folder of the user's own. A program will
   * run the launcher found here, so it is not written where somebody else decides what the folder holds: a link to
   * somewhere else, or a folder another account made first (possible when `XDG_STATE_HOME` points at a shared place).
   * A folder of the user's that was open to others is closed.
   */
  private async ownFolder(): Promise<boolean> {
    const made = await fs.mkdir(this.dir, { recursive: true, mode: 0o700 }); // the first folder it made, if any
    const info = await fs.lstat(this.dir);
    const uid = process.getuid?.(); // not on Windows, where the profile's own access rules do this
    if (!info.isDirectory() || (uid !== undefined && info.uid !== uid)) throw new Error("not a folder of the user's own");
    await fs.chmod(this.dir, 0o700);
    return made !== undefined;
  }

  /** Replaces a file in the folder whole (see `replaceFile`), once the folder is known to be the user's own. */
  private async replace(file: string, body: string, mode: number): Promise<boolean> {
    try {
      await this.ownFolder();
    } catch {
      return false;
    }
    return replaceFile(file, body, mode);
  }

  // ── the extension's side ──

  /**
   * Makes the usage file say what the status bar knows after a check: a reading newer than the one in the file is written
   * (another window may have written a newer one meanwhile), and with no login at all the file is removed, because the
   * reading it holds was for a login that is gone. `false` when the file could not be made to say so: a program reading it
   * goes on seeing the reading before, which is worth a line in the log.
   */
  async publish(state: { status: Status; snapshot?: Snapshot }): Promise<boolean> {
    if (state.status === "noCreds") {
      return fs.rm(this.usageFile, { force: true }).then(() => true, () => false);
    }
    const snapshot = state.snapshot;
    if (!snapshot) return true;
    const current = await this.read();
    if (current && Date.parse(current.checkedAt) >= snapshot.checkedAt) return true;
    return this.replace(this.usageFile, `${JSON.stringify(toUsage(snapshot), null, 2)}\n`, 0o600);
  }

  /** Writes the launcher that runs `cliPath`, the command inside the installed extension. */
  async installLauncher(cliPath: string): Promise<boolean> {
    return this.replace(this.launcherFile, launcherSource(cliPath), 0o700);
  }

  /**
   * Marks the folder as used by this process, which has the setting on, and puts back the launcher if it is missing.
   * Called when the setting is switched on and at every check after, so that a folder another window removed (a version
   * before these marks, or one that raced this window at start) comes back by itself. `restored` says something had to be
   * put back (the mark, the launcher or the folder); `newFolder`, that the folder itself was made again, so a watch on the
   * old one sees nothing any more.
   */
  async hold(cliPath: string, pid = process.pid): Promise<{ restored: boolean; newFolder: boolean }> {
    let restored = false;
    let newFolder = false;
    try {
      newFolder = await this.ownFolder();
      restored = newFolder;
      await fs.mkdir(this.holdersDir, { mode: 0o700 }).catch((e: { code?: unknown }) => {
        if (e.code !== "EEXIST") throw e;
      });
      await fs.writeFile(this.holderFile(pid), "", { flag: "wx", mode: 0o600 }).then(
        () => (restored = true),
        (e: { code?: unknown }) => {
          if (e.code !== "EEXIST") throw e;
        },
      );
    } catch {
      return { restored: false, newFolder }; // best effort, like every write here
    }
    const launcher = await fs.access(this.launcherFile).then(() => true, () => false);
    if (!launcher) restored = (await this.installLauncher(cliPath)) || restored;
    return { restored, newFolder };
  }

  /** Takes this process's mark away: it is closing. A mark left by one that died is cleared by the next `letGo`. */
  async release(pid = process.pid): Promise<void> {
    await fs.rm(this.holderFile(pid), { force: true }).catch(() => {});
  }

  /**
   * The setting is off for this process: it takes its mark away, and removes the folder unless another running process
   * still has the setting on (a window of another profile whose settings are its own). Returns whether it was removed.
   */
  async letGo(pid = process.pid, running: (pid: number) => boolean = isRunning): Promise<boolean> {
    await this.release(pid);
    if (await this.heldByOthers(pid, running)) return false;
    await this.remove();
    return true;
  }

  /**
   * Whether a running process other than `self` holds the folder. A mark that is not a running process's is cleared on the
   * way. `self`'s own is skipped: one a check of its own put back a moment ago is not a reason to keep the folder.
   */
  private async heldByOthers(self: number, running: (pid: number) => boolean): Promise<boolean> {
    let names: string[];
    try {
      names = await fs.readdir(this.holdersDir);
    } catch {
      return false;
    }
    let held = false;
    for (const name of names) {
      if (name === String(self)) continue;
      if (PID_NAME.test(name) && running(Number(name))) held = true;
      else await fs.rm(path.join(this.holdersDir, name), { recursive: true, force: true }).catch(() => {});
    }
    return held;
  }

  /**
   * Takes the request for a fresh reading, if there is one. Every window sees the request and one alone may answer it:
   * the one that creates the claim file, which an exclusive create (`wx`) allows to one of them on every system. Removing
   * the request is not enough on its own: on Windows several windows removing it at once can each be told they did, while
   * the file is still pending deletion. The claim is held until the request is gone, so a window that comes after finds
   * no request; one left behind by a window that died is cleared once it is old, and that call takes nothing.
   */
  async claimRequest(): Promise<boolean> {
    if (!(await this.pending())) return false;
    try {
      await fs.writeFile(this.claimFile, "", { flag: "wx", mode: 0o600 });
    } catch {
      const info = await fs.stat(this.claimFile).catch(() => undefined);
      if (info && Date.now() - info.mtimeMs > STALE_CLAIM_MS) await fs.rm(this.claimFile, { force: true }).catch(() => {});
      return false;
    }
    try {
      await fs.unlink(this.requestFile);
      return true;
    } catch {
      return false; // taken and removed by a window that held the claim just before this one
    } finally {
      await fs.rm(this.claimFile, { force: true }).catch(() => {});
    }
  }

  /** Whether a request for a fresh reading is waiting, without taking it. */
  async pending(): Promise<boolean> {
    try {
      await fs.access(this.requestFile);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Removes the three files and the marks, and the folder if nothing else is in it, whoever holds it. Switching the setting
   * off goes through `letGo`, which leaves the folder to the windows that still have it on.
   */
  async remove(): Promise<void> {
    for (const file of [this.usageFile, this.requestFile, this.claimFile, this.launcherFile]) {
      await fs.rm(file, { force: true }).catch(() => {});
    }
    await fs.rm(this.holdersDir, { recursive: true, force: true }).catch(() => {});
    await fs.rmdir(this.dir).catch(() => {});
  }

  // ── the command's side ──

  /** The reading in the usage file, or `undefined` when there is none or it cannot be read. */
  async read(): Promise<Usage | undefined> {
    try {
      return parseUsage(JSON.parse(await fs.readFile(this.usageFile, "utf8")));
    } catch {
      return undefined;
    }
  }

  /** Whether the folder is there, which it is only while the setting is on. */
  async present(): Promise<boolean> {
    try {
      return (await fs.stat(this.dir)).isDirectory();
    } catch {
      return false;
    }
  }

  /**
   * Asks the extension for a fresh reading. `false` when there is nobody to ask: the folder is the extension's to make,
   * and it is not there while the setting is off.
   */
  async request(): Promise<boolean> {
    try {
      await fs.writeFile(this.requestFile, `${new Date().toISOString()}\n`, { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  /** Takes back a request nobody answered, so that it is not answered hours later, when VS Code is opened. */
  async cancelRequest(): Promise<void> {
    await fs.rm(this.requestFile, { force: true }).catch(() => {});
  }
}
