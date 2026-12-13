// The child processes the unit tests start (node running a script or the command, git), each with a time limit.
// A synchronous child that never ends blocks the test file's whole event loop, so `--test-timeout` cannot end it: without
// a limit of its own, a child that hangs (once, on a macOS runner) stalls the run until CI cancels the job, which names no
// test. With one, it is killed and the test it belongs to fails, saying so.
const { execFileSync, spawnSync } = require("node:child_process");
const path = require("node:path");

/** Far above what any of them takes (well under a second), far below CI's job timeout. */
const CHILD_TIMEOUT_MS = 30_000;

function describe(command, args) {
  return [path.basename(command), ...args.map((a) => path.basename(String(a)))].join(" ");
}

/** `spawnSync` with the time limit; throws if the child could not run or had to be killed, so a hang fails by name. */
function spawnChild(command, args, options = {}) {
  const timeout = options.timeout ?? CHILD_TIMEOUT_MS;
  const result = spawnSync(command, args, { ...options, timeout });
  if (result.error) {
    const why = result.error.code === "ETIMEDOUT" ? `still running after ${timeout / 1000}s, killed` : result.error.message;
    throw new Error(`${describe(command, args)}: ${why}`);
  }
  return result;
}

/** `execFileSync` with the time limit: a child that has to be killed throws, as one that exits with a failure does. */
function execChild(command, args, options = {}) {
  return execFileSync(command, args, { timeout: CHILD_TIMEOUT_MS, ...options });
}

module.exports = { CHILD_TIMEOUT_MS, spawnChild, execChild };
