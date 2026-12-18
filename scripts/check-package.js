#!/usr/bin/env node
// Checks what `vsce package` would put in the .vsix: exactly the files the extension needs. Anything else (a source, a
// test, a CI file, Claude's settings, a report, a secret, a dependency) fails the check, whether or not anybody thought of
// it: a new file that should ship is added to SHIPPED here.
//
//   npm run test:package

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
/** Every module in src/, compiled: a new one is checked without anybody adding it here. */
const COMPILED = fs
  .readdirSync(path.join(ROOT, "src"))
  .filter((f) => f.endsWith(".ts"))
  .map((f) => `out/${f.replace(/\.ts$/, ".js")}`);
// `vsce ls` prints source names; inside the .vsix it renames README.md, CHANGELOG.md and LICENSE.
const SHIPPED = ["package.json", "README.md", "CHANGELOG.md", "LICENSE", "images/icon.png", "images/charts.svg", ...COMPILED];

function listing() {
  const vsce = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "vsce.cmd" : "vsce");
  const out = execFileSync(vsce, ["ls", "--no-dependencies"], { encoding: "utf8", shell: process.platform === "win32" });
  return out
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\\/g, "/"))
    .filter(Boolean);
}

/** Problems with a list of packaged paths; empty when it is right. */
function check(files) {
  const lower = (names) => new Set(names.map((f) => f.toLowerCase()));
  const packaged = lower(files);
  const shipped = lower(SHIPPED);
  return [
    ...SHIPPED.filter((f) => !packaged.has(f.toLowerCase())).map((f) => `missing from the package: ${f}`),
    ...files.filter((f) => !shipped.has(f.toLowerCase())).map((f) => `must not be packaged: ${f}`),
  ];
}

if (require.main === module) {
  const files = listing();
  const problems = check(files);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`package contents ok (${files.length} files):\n  ${files.join("\n  ")}`);
}

module.exports = { check };
