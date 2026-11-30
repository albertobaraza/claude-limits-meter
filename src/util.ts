// Small helpers for reading untrusted JSON and replacing a file whole. Node built-ins only, and nothing of a login, so the
// command line's modules (export.ts, cli.ts) may use them too.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";

export const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** A temporary name beside `file` that nobody can guess, so nobody can plant a file or a link there before it is created. */
export function tmpName(file: string): string {
  return `${file}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
}

/**
 * Replaces `file` whole (write-then-rename), so a reader never sees half of one. The temporary is created exclusively
 * ("wx") under `tmpName`. `false` when it could not be written; it never throws.
 */
export async function replaceFile(file: string, body: string, mode: number): Promise<boolean> {
  const tmp = tmpName(file);
  try {
    await fs.writeFile(tmp, body, { flag: "wx", mode });
    await fs.rename(tmp, file);
    return true;
  } catch {
    await fs.rm(tmp, { force: true }).catch(() => {});
    return false;
  }
}
