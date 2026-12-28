// Small helpers for reading untrusted JSON and replacing a file whole. Node built-ins only, and nothing of a login, so the
// command line's modules (export.ts, cli.ts) may use them too.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

export const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * The home folder. A user with no passwd entry (a container run under an arbitrary uid) and no `HOME` has none, and Node
 * throws; the root then stands in, where no login is found, instead of the extension failing to start.
 */
export function homeDir(): string {
  try {
    return os.homedir();
  } catch {
    return path.parse(process.cwd()).root;
  }
}

/** A temporary name beside `file` that nobody can guess, so nobody can plant a file or a link there before it is created. */
export function tmpName(file: string): string {
  return `${file}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
}

/** `fs.rename`, or what a test puts in its place. */
export type Rename = (from: string, to: string) => Promise<void>;

/** How long after each refusal a rename is tried again (ms): seven tries in all, over two thirds of a second. */
const RENAME_RETRY_MS: readonly number[] = [10, 20, 40, 80, 160, 320];
/** What a rename is refused with while the file it would replace is open somewhere. */
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * Renames `from` over `to`, and tries again for a moment when the system refuses because `to` is in use. Windows does
 * not replace a file that any program has open, one that is only reading it included: the rename fails (EPERM) for as
 * long as the reader, or a virus scanner looking at what was just written, holds the file, which is an instant. Given
 * up at once, a reading written while a program read the one before was lost. Throws what the last try threw.
 */
export async function renameOver(from: string, to: string, rename: Rename = fs.rename, retryMs = RENAME_RETRY_MS): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (tries >= retryMs.length || typeof code !== "string" || !HELD.has(code)) throw e;
      await new Promise((resolve) => setTimeout(resolve, retryMs[tries]));
    }
  }
}

/**
 * Replaces `file` whole (write-then-rename, see `renameOver`), so a reader never sees half of one. The temporary is
 * created exclusively ("wx") under `tmpName`. `false` when it could not be written; it never throws.
 */
export async function replaceFile(file: string, body: string, mode: number, rename: Rename = fs.rename): Promise<boolean> {
  const tmp = tmpName(file);
  try {
    await fs.writeFile(tmp, body, { flag: "wx", mode });
    await renameOver(tmp, file, rename);
    return true;
  } catch {
    await fs.rm(tmp, { force: true }).catch(() => {});
    return false;
  }
}
