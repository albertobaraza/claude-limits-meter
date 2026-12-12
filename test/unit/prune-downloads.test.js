// The test runners' housekeeping (test/integration/common.js): old VS Code downloads are removed, the ones in use are kept.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pruneDownloads } = require("../integration/common");

test("old VS Code downloads are removed: the newest, the oldest supported and the one asked for stay, and nothing else is touched", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-prune-test-"));
  const all = ["vscode-linux-x64-1.85.0", "vscode-linux-x64-1.125.0", "vscode-linux-x64-1.99.3", "vscode-linux-x64-1.140.0", "vscode-linux-x64-1.150.0", "vscode-darwin-arm64-1.149.1"];
  for (const name of [...all, "screenshots", "vscode-linux-x64-insiders", "user-data"]) fs.mkdirSync(path.join(dir, name, "inside"), { recursive: true });
  try {
    const removed = pruneDownloads(dir, ["1.125.0", "1.140.0"]);
    assert.deepEqual(removed.sort(), ["vscode-darwin-arm64-1.149.1", "vscode-linux-x64-1.85.0", "vscode-linux-x64-1.99.3"]);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["screenshots", "user-data", "vscode-linux-x64-1.125.0", "vscode-linux-x64-1.140.0", "vscode-linux-x64-1.150.0", "vscode-linux-x64-insiders"]);
    assert.deepEqual(pruneDownloads(dir, ["1.125.0", undefined]), ["vscode-linux-x64-1.140.0"], "no version asked for");
    assert.deepEqual(pruneDownloads(path.join(dir, "missing")), [], "nothing downloaded yet");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
