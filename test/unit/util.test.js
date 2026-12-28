// Replacing a file whole (src/util.ts): the rename that does it, and what happens while the file is in use.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { homeDir, renameOver, replaceFile, tmpName } = require("../../out/util.js");

function makeDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "claude-util-test-"));
}

/** An error as the file system throws one. */
const refusal = (code) => Object.assign(new Error(`${code}: operation refused, rename`), { code });

/** A rename that is refused with each of `codes` in turn and then goes through, and the times it was tried at. */
function refusing(...codes) {
  const triedAt = [];
  const rename = async (from, to) => {
    triedAt.push(Date.now());
    const code = codes[triedAt.length - 1];
    if (code) throw refusal(code);
    await fs.promises.rename(from, to);
  };
  return { rename, triedAt };
}

test("a temporary name is beside the file, of this process, and never the same twice", () => {
  const a = tmpName("/x/usage.json");
  assert.match(a, new RegExp(`^/x/usage\\.json\\.${process.pid}\\.[0-9a-f]{16}\\.tmp$`));
  assert.notEqual(a, tmpName("/x/usage.json"));
});

test("a file is replaced whole, and no temporary file is left beside it", async () => {
  const dir = makeDir();
  const file = path.join(dir, "usage.json");
  assert.equal(await replaceFile(file, "one", 0o600), true);
  assert.equal(await replaceFile(file, "two", 0o600), true);
  assert.equal(fs.readFileSync(file, "utf8"), "two");
  assert.deepEqual(fs.readdirSync(dir), ["usage.json"]);
});

// What Windows does to a rename while any program has the file it would replace open, a reader included: it refuses, for
// as long as the file is held. A program polling the usage file, as the command and the integration test do, made the
// extension's write fail now and then, and the reading was dropped.
test("a file a reader has open is replaced once the reader lets go of it", async (t) => {
  const dir = makeDir();
  const file = path.join(dir, "usage.json");
  fs.writeFileSync(file, "old");
  const refused = [];
  const rename = (from, to) =>
    fs.promises.rename(from, to).catch((e) => {
      refused.push(e.code);
      throw e;
    });

  const reader = await fs.promises.open(file, "r"); // opened as readFile opens it
  const letGo = setTimeout(() => void reader.close(), 60);
  try {
    assert.equal(await replaceFile(file, "new", 0o600, rename), true);
  } finally {
    clearTimeout(letGo);
    await reader.close().catch(() => {});
  }
  assert.equal(fs.readFileSync(file, "utf8"), "new");
  assert.deepEqual(fs.readdirSync(dir), ["usage.json"]);
  t.diagnostic(
    refused.length
      ? `${process.platform}: the rename was refused ${refused.length} times (${[...new Set(refused)].join(", ")}) while the reader had the file open`
      : `${process.platform}: the rename went through while the reader had the file open`,
  );
});

for (const code of ["EPERM", "EACCES", "EBUSY"]) {
  test(`a rename refused with ${code} is tried again, a little later each time, until it goes through`, async () => {
    const dir = makeDir();
    const [from, to] = [path.join(dir, "new"), path.join(dir, "old")];
    fs.writeFileSync(from, "new");
    fs.writeFileSync(to, "old");
    const { rename, triedAt } = refusing(code, code, code);
    await renameOver(from, to, rename, [1, 20, 40]);
    assert.equal(triedAt.length, 4);
    assert.ok(triedAt[2] - triedAt[1] >= 15, "the second wait is the longer one it was given");
    assert.equal(fs.readFileSync(to, "utf8"), "new");
    assert.deepEqual(fs.readdirSync(dir), ["old"]);
  });
}

test("a rename still refused after the last wait throws what it was refused with", async () => {
  const { rename, triedAt } = refusing("EPERM", "EPERM", "EPERM");
  await assert.rejects(renameOver("/x/a", "/x/b", rename, [1, 1]), { code: "EPERM" });
  assert.equal(triedAt.length, 3, "once, and once more after each wait");
});

test("a rename that fails for another reason is not tried again", async () => {
  for (const error of [refusal("ENOENT"), refusal("EISDIR"), new Error("no code at all"), null]) {
    let tries = 0;
    const rename = async () => {
      tries++;
      throw error;
    };
    await assert.rejects(renameOver("/x/a", "/x/b", rename, [1, 1]), (e) => e === error);
    assert.equal(tries, 1);
  }
});

test("a file that stays in use is given up on: nothing thrown, the old content kept, and no temporary file left", async () => {
  const dir = makeDir();
  const file = path.join(dir, "usage.json");
  fs.writeFileSync(file, "old");
  let tries = 0;
  const held = async () => {
    tries++;
    throw refusal("EPERM");
  };
  assert.equal(await replaceFile(file, "new", 0o600, held), false);
  assert.equal(tries, 7, "the first try and the six after it");
  assert.equal(fs.readFileSync(file, "utf8"), "old");
  assert.deepEqual(fs.readdirSync(dir), ["usage.json"]);
});

test("a file whose folder is not there is not written, and nothing is thrown", async () => {
  assert.equal(await replaceFile(path.join(makeDir(), "missing", "usage.json"), "x", 0o600), false);
});

test("a user with no home folder (a container under an arbitrary uid) gets the root, not an error", () => {
  assert.equal(homeDir(), os.homedir());
  const real = os.homedir;
  os.homedir = () => {
    throw Object.assign(new Error("ENOENT: no such file or directory, uv_os_homedir"), { code: "ENOENT" });
  };
  try {
    assert.equal(homeDir(), path.parse(process.cwd()).root);
  } finally {
    os.homedir = real;
  }
});
