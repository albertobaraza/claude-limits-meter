// Run with `npm test`. Exercises out/claude.js against a local mock server, a temp
// credentials file and a stubbed `security` command. Runs on Linux, macOS and Windows.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const c = require("../../out/claude.js");

const NOW = 1_800_000_000_000;
const isWindows = process.platform === "win32";
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

function tmpCreds(oauth, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-usage-test-"));
  const file = path.join(dir, ".credentials.json");
  fs.writeFileSync(file, JSON.stringify({ ...extra, claudeAiOauth: oauth }), { mode: 0o600 });
  return file;
}

/** Mock of the token + usage endpoints; records requests. */
async function mockServer(handlers = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      requests.push({ url: req.url, headers: req.headers, body });
      const h = handlers[req.url] ?? ((_, r) => ((r.statusCode = 404), r.end()));
      h(req, res);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}

const json = (obj, status = 200) => (_, res) => {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
};

/** Client wired to the mock server. `over` overrides any option. */
function makeClient(credsPath, base, over = {}) {
  const warnings = [];
  const notes = [];
  const execCalls = [];
  const opts = {
    credsPath,
    tokenUrl: `${base}/token`,
    usageUrl: `${base}/usage`,
    userAgent: "test-agent/1.0",
    platform: "linux",
    username: "tester",
    exec: async (file, args) => {
      execCalls.push([file, ...args]);
      throw new Error("no keychain");
    },
    refreshEnabled: () => false,
    clientId: async () => "client-123",
    onWarn: (m) => warnings.push(m),
    onNote: (m) => notes.push(m),
    now: () => NOW,
    ...over,
  };
  return { client: new c.ClaudeClient(opts), warnings, notes, execCalls };
}

const FRESH = { accessToken: "A", refreshToken: "R", expiresAt: NOW + 3_600_000 };
const EXPIRED = { accessToken: "OLD", refreshToken: "R1", expiresAt: NOW - 1 };

// ── Linux / Windows / WSL / remote: credentials file ─────────────────────────

test("fresh token is returned without touching the network", async () => {
  const srv = await mockServer();
  const { client } = makeClient(tmpCreds(FRESH), srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "A" });
  assert.equal(srv.requests.length, 0);
  srv.close();
});

test("no credentials file gives 'none'", async () => {
  const srv = await mockServer();
  const { client } = makeClient(path.join(os.tmpdir(), "does-not-exist", "creds.json"), srv.base);
  assert.deepEqual(await client.getToken(), { kind: "none" });
  srv.close();
});

test("an expired token is reported, not refreshed, unless refreshing is switched on", async () => {
  const file = tmpCreds(EXPIRED);
  const srv = await mockServer();
  const { client } = makeClient(file, srv.base); // refreshEnabled: false
  assert.deepEqual(await client.getToken(), { kind: "expired" });
  assert.equal(srv.requests.length, 0, "no refresh request");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).claudeAiOauth.accessToken, "OLD", "file untouched");
  srv.close();
});

test("a picked-up token that Claude Code refreshed meanwhile is used on the next check", async () => {
  const file = tmpCreds(EXPIRED);
  const srv = await mockServer();
  const { client } = makeClient(file, srv.base);
  assert.equal((await client.getToken()).kind, "expired");
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { ...FRESH, accessToken: "CC-REFRESHED" } }));
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "CC-REFRESHED" });
  srv.close();
});

test("expired with no refresh token is 'expired' even when refreshing is on", async () => {
  const srv = await mockServer();
  const { client } = makeClient(tmpCreds({ accessToken: "OLD", expiresAt: NOW - 1 }), srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "expired" });
  assert.equal(srv.requests.length, 0);
  srv.close();
});

test("with refreshing on, an expired token is renewed and written back (other fields and file mode kept)", async () => {
  const file = tmpCreds({ ...EXPIRED, scopes: ["x"] }, { other: 1 });
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client, warnings } = makeClient(file, srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });

  assert.deepEqual(JSON.parse(srv.requests[0].body), { grant_type: "refresh_token", refresh_token: "R1", client_id: "client-123" });
  assert.equal(srv.requests[0].headers["user-agent"], "test-agent/1.0");

  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(saved.other, 1);
  assert.deepEqual(saved.claudeAiOauth.scopes, ["x"]);
  assert.equal(saved.claudeAiOauth.accessToken, "NEW");
  assert.equal(saved.claudeAiOauth.refreshToken, "R2");
  assert.equal(saved.claudeAiOauth.expiresAt, NOW + 3_600_000);
  if (!isWindows) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [".credentials.json"], "no temp file left behind");
  assert.deepEqual(warnings, []);
  srv.close();
});

test("a rotated-out refresh token is not fatal if another process already refreshed", async () => {
  const file = tmpCreds(EXPIRED);
  const srv = await mockServer({
    "/token": (_, res) => {
      // Claude Code wins the race: it rewrites the file, our request is rejected
      fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: "THEIRS", refreshToken: "R9", expiresAt: NOW + 3_600_000 } }));
      res.statusCode = 400;
      res.end("invalid_grant");
    },
  });
  const { client } = makeClient(file, srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "THEIRS" });
  srv.close();
});

test("refresh failure with nothing fresh on disk throws, without leaking the response body", async () => {
  const srv = await mockServer({ "/token": (_, res) => ((res.statusCode = 401), res.end("secret-body")) });
  const { client } = makeClient(tmpCreds(EXPIRED), srv.base, { refreshEnabled: () => true });
  await assert.rejects(client.getToken(), (e) => {
    assert.ok(e instanceof c.HttpError);
    assert.equal(e.status, 401);
    assert.ok(!e.message.includes("secret-body"));
    return true;
  });
  srv.close();
});

test("a redirect from the token endpoint is not followed: the refresh token goes nowhere else", async () => {
  const elsewhere = await mockServer({ "/other": json({ access_token: "X", expires_in: 3600 }) });
  for (const status of [301, 302, 307, 308]) {
    const file = tmpCreds(EXPIRED);
    const srv = await mockServer({ "/token": (_, res) => ((res.statusCode = status), res.setHeader("location", `${elsewhere.base}/other`), res.end()) });
    const { client } = makeClient(file, srv.base, { refreshEnabled: () => true });
    await assert.rejects(client.getToken(), (e) => e instanceof c.HttpError && e.status === status, `HTTP ${status}`);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).claudeAiOauth.accessToken, "OLD", "the login is untouched");
    srv.close();
  }
  assert.deepEqual(elsewhere.requests, [], "the other host was never contacted, so it never saw the refresh token");
  elsewhere.close();
});

test("a redirect from the usage endpoint is not followed either", async () => {
  const elsewhere = await mockServer({ "/other": json({}) });
  const srv = await mockServer({ "/usage": (_, res) => ((res.statusCode = 307), res.setHeader("location", `${elsewhere.base}/other`), res.end()) });
  const { client } = makeClient("unused", srv.base);
  await assert.rejects(client.fetchUsage("TOK"), (e) => e instanceof c.HttpError && e.status === 307);
  assert.deepEqual(elsewhere.requests, []);
  elsewhere.close();
  srv.close();
});

test("a token answer that is not the documented shape is an error and leaves the login on disk alone", async () => {
  const answers = [
    ["{}", (_, res) => res.end("{}")],
    ["an error object", json({ error: "invalid_grant" })],
    ["no expiry", json({ access_token: "NEW" })],
    ["a zero expiry", json({ access_token: "NEW", expires_in: 0 })],
    ["an expiry that is not a number", json({ access_token: "NEW", expires_in: "3600" })],
    ["an empty access token", json({ access_token: "", expires_in: 3600 })],
    ["an expiry beyond a year", json({ access_token: "NEW", expires_in: 365 * 24 * 3600 + 1 })],
    ["an expiry that would overflow", json({ access_token: "NEW", expires_in: 1e308 })],
    ["an access token with a newline", json({ access_token: "NEW\nTOKEN", expires_in: 3600 })],
    ["an access token with a space", json({ access_token: "NEW TOKEN", expires_in: 3600 })],
    ["an access token that is not ASCII", json({ access_token: "NEW\u00e9", expires_in: 3600 })],
    ["a refresh token that is not a string", json({ access_token: "NEW", refresh_token: 7, expires_in: 3600 })],
    ["null", (_, res) => res.end("null")],
    ["an array", (_, res) => res.end("[]")],
  ];
  for (const [what, handler] of answers) {
    const file = tmpCreds(EXPIRED);
    const before = fs.readFileSync(file, "utf8");
    const srv = await mockServer({ "/token": handler });
    const { client, warnings } = makeClient(file, srv.base, { refreshEnabled: () => true });
    await assert.rejects(client.getToken(), (e) => e instanceof c.BadResponseError && e.message === "Token refresh failed: unexpected response", what);
    assert.equal(fs.readFileSync(file, "utf8"), before, `${what}: the file is byte for byte as it was`);
    assert.deepEqual(warnings, []);
    srv.close();
  }
});

test("a body that is not JSON is reported without quoting any of it", async () => {
  const body = "<html>captive portal secret-body</html>";
  const srv = await mockServer({ "/token": (_, res) => res.end(body), "/usage": (_, res) => res.end(body) });
  const { client } = makeClient(tmpCreds(EXPIRED), srv.base, { refreshEnabled: () => true });
  for (const call of [() => client.getToken(), () => client.fetchUsage("TOK")]) {
    await assert.rejects(call(), (e) => {
      assert.ok(e instanceof c.BadResponseError);
      assert.ok(/: unexpected response$/.test(e.message));
      assert.ok(!e.message.includes("html") && !e.message.includes("secret-body") && !e.message.includes("portal"), e.message);
      return true;
    });
  }
  srv.close();
});

test("a usage answer that is not an object is an error", async () => {
  for (const body of ["null", "[]", '"text"', "7"]) {
    const srv = await mockServer({ "/usage": (_, res) => res.end(body) });
    const { client } = makeClient("unused", srv.base);
    await assert.rejects(client.fetchUsage("TOK"), (e) => e instanceof c.BadResponseError, body);
    srv.close();
  }
});

test("a login another process saved while ours was being renewed is kept, not overwritten", async () => {
  const file = tmpCreds(EXPIRED);
  const theirs = { accessToken: "THEIRS", refreshToken: "R9", expiresAt: NOW + 3_600_000 };
  const srv = await mockServer({
    "/token": (req, res) => {
      fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: theirs })); // Claude Code saves its own renewal meanwhile
      json({ access_token: "OURS", refresh_token: "R2", expires_in: 3600 })(req, res);
    },
  });
  const { client, warnings } = makeClient(file, srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "THEIRS" }, "their login is used for this check");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).claudeAiOauth, theirs, "and it is still what is on disk");
  assert.deepEqual(warnings, [], "nothing was lost, so nothing to warn about");
  assert.equal(srv.requests.length, 1);
  srv.close();
});

test("when the login another process saved is no use, the renewal stays in memory and the file is still left alone", async () => {
  const file = tmpCreds(EXPIRED);
  const theirs = { accessToken: "THEIRS-OLD", refreshToken: "R9", expiresAt: NOW - 1 }; // not fresh either
  const srv = await mockServer({
    "/token": (req, res) => {
      fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: theirs }));
      json({ access_token: "OURS", refresh_token: "R2", expires_in: 3600 })(req, res);
    },
  });
  const { client } = makeClient(file, srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "OURS" });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).claudeAiOauth, theirs, "the file was not overwritten");
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "OURS" }, "and the renewal is kept for the next check");
  assert.equal(srv.requests.length, 1, "without asking again");
  srv.close();
});

test("a credentials file that is group or world readable is made private when it is rewritten, and the log says so", { skip: isWindows }, async () => {
  const file = tmpCreds(EXPIRED);
  fs.chmodSync(file, 0o644);
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client, notes, warnings } = makeClient(file, srv.base, { refreshEnabled: () => true });
  assert.equal((await client.getToken()).kind, "ok");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /readable by you only \(it was mode 644\)/);
  assert.ok(!notes[0].includes("NEW") && !notes[0].includes("R1"), "no token in the note");
  assert.deepEqual(warnings, []);
  srv.close();
});

test("a file that is already private is left private, silently, and an owner-only mode is never widened", { skip: isWindows }, async () => {
  for (const mode of [0o600, 0o400 | 0o200]) {
    const file = tmpCreds(EXPIRED);
    fs.chmodSync(file, mode);
    const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
    const { client, notes } = makeClient(file, srv.base, { refreshEnabled: () => true });
    assert.equal((await client.getToken()).kind, "ok");
    assert.equal(fs.statSync(file).mode & 0o777, mode);
    assert.deepEqual(notes, []);
    srv.close();
  }
});

test("a renewed login that cannot be saved is kept in memory and the user is warned", { skip: isWindows || isRoot }, async () => {
  const file = tmpCreds(EXPIRED);
  const dir = path.dirname(file);
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client, warnings } = makeClient(file, srv.base, { refreshEnabled: () => true });
  fs.chmodSync(dir, 0o500); // readable, not writable: the temp file cannot be created
  try {
    assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /could not save/);
    // The file still holds the dead refresh token, but the next check must not use it again.
    assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });
    assert.equal(srv.requests.length, 1, "no second refresh with the rotated-out token");
  } finally {
    fs.chmodSync(dir, 0o700);
    srv.close();
  }
});

test("a symlinked credentials file stays a symlink after a renewal", { skip: isWindows }, async () => {
  const real = tmpCreds(EXPIRED);
  const link = path.join(path.dirname(real), "link.json");
  fs.symlinkSync(real, link);
  const srv = await mockServer({ "/token": json({ access_token: "NEW", expires_in: 60 }) });
  const { client } = makeClient(link, srv.base, { refreshEnabled: () => true });
  assert.equal((await client.getToken()).kind, "ok");
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(JSON.parse(fs.readFileSync(real, "utf8")).claudeAiOauth.refreshToken, "R1", "old refresh token kept when none returned");
  srv.close();
});

test("the write-back never writes through a link or file planted at a predictable temporary name", { skip: isWindows }, async () => {
  const file = tmpCreds(EXPIRED);
  const real = fs.realpathSync(file);
  const canary = path.join(path.dirname(real), "canary.txt");
  fs.writeFileSync(canary, "CANARY");
  fs.symlinkSync(canary, `${real}.${process.pid}.tmp`); // where the old code wrote its temporary file
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client, warnings } = makeClient(file, srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });
  assert.equal(fs.readFileSync(canary, "utf8"), "CANARY", "nothing was written through the planted link");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).claudeAiOauth.accessToken, "NEW", "the login was saved");
  assert.deepEqual(warnings, []);
  srv.close();
});

test("a refresh token the server refused is not sent again for five minutes, unless the login changes", async () => {
  const file = tmpCreds(EXPIRED);
  const srv = await mockServer({ "/token": (_, res) => ((res.statusCode = 400), res.end("invalid_grant")) });
  let t = NOW;
  const { client } = makeClient(file, srv.base, { refreshEnabled: () => true, now: () => t });
  const refused = (e) => e instanceof c.HttpError && e.status === 400;
  await assert.rejects(client.getToken(), refused);
  assert.equal(srv.requests.length, 1);
  t += 4 * 60_000;
  await assert.rejects(client.getToken(), refused, "the same refusal is reported, so the bar still says what is wrong");
  assert.equal(srv.requests.length, 1, "and the token was not sent again");
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { ...EXPIRED, refreshToken: "R-NEW-LOGIN" } }));
  await assert.rejects(client.getToken(), refused);
  assert.equal(srv.requests.length, 2, "a new login has a new refresh token: that one is tried at once");
  t += 6 * 60_000;
  await assert.rejects(client.getToken(), refused);
  assert.equal(srv.requests.length, 3, "after five minutes it is tried again");
  srv.close();
});

test("a refresh that Claude Code won the race for, or that needed no token, leaves nothing to wait for", async () => {
  const file = tmpCreds(EXPIRED);
  let answers = 0;
  const srv = await mockServer({ "/token": (_, res) => (answers++ === 0 ? ((res.statusCode = 400), res.end()) : json({ access_token: "NEW", expires_in: 3600 })(_, res)) });
  const { client } = makeClient(file, srv.base, { refreshEnabled: () => true });
  await assert.rejects(client.getToken(), c.HttpError);
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { ...FRESH, accessToken: "CC-REFRESHED" } })); // Claude Code renewed
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "CC-REFRESHED" }, "a fresh login is used at once, whatever happened before");
  srv.close();
});

test("an unsaved renewal is dropped when the login is replaced or logged out, and never replaces another account", { skip: isWindows || isRoot }, async () => {
  const file = tmpCreds(EXPIRED);
  const dir = path.dirname(file);
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client } = makeClient(file, srv.base, { refreshEnabled: () => true });
  fs.chmodSync(dir, 0o500); // the renewal cannot be saved
  try {
    assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });
    assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" }, "still the login it was renewed from: kept");
  } finally {
    fs.chmodSync(dir, 0o700);
  }
  // Another account logs in. Its token expires sooner than the unsaved one, which used to be enough for the old one to win.
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: "B", refreshToken: "RB", expiresAt: NOW + 120_000 } }));
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "B" });
  // Logged out: nothing is left of either.
  fs.rmSync(file);
  assert.deepEqual(await client.getToken(), { kind: "none" });
  srv.close();
});

test("the Keychain is never consulted off macOS", async () => {
  const srv = await mockServer();
  for (const platform of ["linux", "win32"]) {
    const { client, execCalls } = makeClient(tmpCreds(FRESH), srv.base, { platform });
    assert.equal((await client.getToken()).kind, "ok");
    assert.deepEqual(execCalls, []);
  }
  srv.close();
});

// ── macOS: Keychain ──────────────────────────────────────────────────────────

const keychainJson = (oauth) => JSON.stringify({ claudeAiOauth: oauth });

test("macOS reads the login from the Keychain (account name first)", async () => {
  const srv = await mockServer();
  const calls = [];
  const { client } = makeClient("/nonexistent/creds.json", srv.base, {
    platform: "darwin",
    exec: async (file, args) => (calls.push([file, ...args]), keychainJson(FRESH) + "\n"),
  });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "A" });
  assert.deepEqual(calls[0], ["/usr/bin/security", "find-generic-password", "-a", "tester", "-s", "Claude Code-credentials", "-w"], "by absolute path, not looked up in PATH");
  srv.close();
});

test("macOS falls back to the account-less Keychain query, and decodes hex output", async () => {
  const srv = await mockServer();
  const { client } = makeClient("/nonexistent/creds.json", srv.base, {
    platform: "darwin",
    exec: async (_file, args) => {
      if (args.includes("-a")) throw new Error("item not found");
      return Buffer.from(keychainJson(FRESH), "utf8").toString("hex");
    },
  });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "A" });
  srv.close();
});

test("macOS asks first with the Keychain query that found the login last time, and still finds it if that stops working", async () => {
  const srv = await mockServer();
  const calls = [];
  let underAccount = false;
  const { client } = makeClient("/nonexistent/creds.json", srv.base, {
    platform: "darwin",
    exec: async (_file, args) => {
      const query = args.includes("-a") ? "account" : "anyAccount";
      calls.push(query);
      if ((query === "account") !== underAccount) throw Object.assign(new Error("not found"), { code: 44 });
      return keychainJson(FRESH);
    },
  });
  await client.getToken();
  assert.deepEqual(calls, ["account", "anyAccount"], "the first check tries the account first");
  calls.length = 0;
  await client.getToken();
  assert.deepEqual(calls, ["anyAccount"], "then one process: the query that worked");
  calls.length = 0;
  underAccount = true;
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "A" });
  assert.deepEqual(calls, ["anyAccount", "account"], "a login that moved is still found");
  srv.close();
});

test("clientIdLookup reads the bundle once, and again only when the installed Claude Code folders change", async () => {
  const exts = fs.mkdtempSync(path.join(os.tmpdir(), "exts-"));
  const install = (version, id) => {
    const dir = path.join(exts, `anthropic.claude-code-${version}`);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "extension.js"), `x={CLIENT_ID:"${id}",OAUTH_FILE_SUFFIX:""}`);
    return dir;
  };
  const lookUp = c.clientIdLookup();
  assert.equal(await lookUp(exts), undefined, "nothing installed");
  const first = install("1.0.0", "9d1c250a-e61b-44d9-88ed-5944d1962f5e");
  assert.equal(await lookUp(exts), "9d1c250a-e61b-44d9-88ed-5944d1962f5e", "an install is seen");
  fs.writeFileSync(path.join(first, "extension.js"), "changed in place");
  assert.equal(await lookUp(exts), "9d1c250a-e61b-44d9-88ed-5944d1962f5e", "the same folders: not read again");
  install("1.1.0", "00000000-0000-4000-8000-000000000001");
  assert.equal(await lookUp(exts), "00000000-0000-4000-8000-000000000001", "an update is read");
});

test("macOS falls back to the credentials file when the Keychain has nothing", async () => {
  const srv = await mockServer();
  const { client } = makeClient(tmpCreds(FRESH), srv.base, {
    platform: "darwin",
    exec: async () => {
      throw new Error("item not found");
    },
  });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "A" });
  srv.close();
});

test("an expired Keychain login is never refreshed by us, even with refreshing on", async () => {
  const srv = await mockServer({ "/token": json({ access_token: "NEW", expires_in: 60 }) });
  const { client } = makeClient("/nonexistent/creds.json", srv.base, {
    platform: "darwin",
    refreshEnabled: () => true,
    exec: async () => keychainJson(EXPIRED),
  });
  assert.deepEqual(await client.getToken(), { kind: "expired" });
  assert.equal(srv.requests.length, 0, "rotating the refresh token would log Claude Code out");
  srv.close();
});

test("garbage from the Keychain is ignored, and is no proof that the login is gone", async () => {
  const srv = await mockServer();
  const { client } = makeClient("/nonexistent/creds.json", srv.base, { platform: "darwin", exec: async () => "not json" });
  assert.deepEqual(await client.getToken(), { kind: "none", unsure: true });
  srv.close();
});

// A file read only because the Keychain did not answer may be a stale copy of the login the Keychain still holds.
const notFound = () => Object.assign(new Error("The specified item could not be found in the keychain."), { code: 44 });

test("macOS renews a file login only when the Keychain said, to every query, that it holds none", async () => {
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client } = makeClient(tmpCreds(EXPIRED), srv.base, {
    platform: "darwin",
    refreshEnabled: () => true,
    exec: async () => {
      throw notFound();
    },
  });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });
  assert.equal(srv.requests.length, 1);
  srv.close();
});

test("a Mac whose Keychain holds no login asks it once a check, not twice, and takes the user's own item first when one appears", async () => {
  const srv = await mockServer();
  const calls = [];
  let item;
  const { client } = makeClient(tmpCreds(FRESH), srv.base, {
    platform: "darwin",
    exec: async (_file, args) => {
      calls.push(args.includes("-a") ? "account" : "anyAccount");
      if (!item) throw notFound();
      return keychainJson(item);
    },
  });
  const asked = async () => {
    calls.length = 0;
    const result = await client.getToken();
    return [result.token, ...calls];
  };
  assert.deepEqual(await asked(), ["A", "account", "anyAccount"], "the first time, both ways");
  assert.deepEqual(await asked(), ["A", "anyAccount"], "then once: what no account holds, the user's own does not hold");
  item = { ...FRESH, accessToken: "K" };
  assert.deepEqual(await asked(), ["K", "anyAccount", "account"], "it holds one again: the user's own item comes first");
  assert.deepEqual(await asked(), ["K", "account"]);
  srv.close();
});

test("a Keychain that held no login and then fails to answer is not taken for one that still holds none", async () => {
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  let locked = false;
  const { client } = makeClient(tmpCreds(EXPIRED), srv.base, {
    platform: "darwin",
    refreshEnabled: () => true,
    exec: async () => {
      throw locked ? Object.assign(new Error("User interaction is not allowed."), { code: 36 }) : notFound();
    },
  });
  assert.equal(await client.peekToken(), undefined, "the Keychain said it holds none, which is remembered");
  locked = true;
  assert.deepEqual(await client.getToken(), { kind: "expired" }, "the file may be a stale copy of a login the Keychain holds");
  assert.equal(srv.requests.length, 0, "so it is not renewed");
  srv.close();
});

test("peekToken hands out a token that is still good and nothing else: it never renews, and asks nobody", async () => {
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  assert.equal(await makeClient(tmpCreds(FRESH), srv.base).client.peekToken(), "A");
  assert.equal(await makeClient(tmpCreds(EXPIRED), srv.base, { refreshEnabled: () => true }).client.peekToken(), undefined);
  assert.equal(await makeClient("/nonexistent/creds.json", srv.base).client.peekToken(), undefined);
  assert.equal(srv.requests.length, 0);
  srv.close();
});

test("a user the system cannot name (a container under an arbitrary uid) does not stop the extension from starting", () => {
  const saved = { USER: process.env.USER, USERNAME: process.env.USERNAME, userInfo: os.userInfo };
  delete process.env.USER;
  delete process.env.USERNAME;
  os.userInfo = () => {
    throw Object.assign(new Error("A system error occurred: uv_os_get_passwd returned ENOENT"), { code: "ERR_SYSTEM_ERROR" });
  };
  try {
    const options = c.defaultOptions({ userAgent: "t", refreshEnabled: () => false, clientId: async () => "", onWarn() {}, onNote() {} });
    assert.equal(options.username, "");
  } finally {
    os.userInfo = saved.userInfo;
    for (const name of ["USER", "USERNAME"]) if (saved[name] !== undefined) process.env[name] = saved[name];
  }
});

test("macOS never renews a file login when the Keychain failed to answer, whatever the failure was", async () => {
  const failures = {
    "a plain error": () => new Error("spawn failed"),
    "access denied (exit 51)": () => Object.assign(new Error("denied"), { code: 51 }),
    "a timeout": () => Object.assign(new Error("timed out"), { killed: true, signal: "SIGTERM", code: null }),
    "not found by one query and an error from the other": null,
  };
  for (const [what, make] of Object.entries(failures)) {
    const srv = await mockServer({ "/token": json({ access_token: "NEW", expires_in: 3600 }) });
    let n = 0;
    const { client } = makeClient(tmpCreds(EXPIRED), srv.base, {
      platform: "darwin",
      refreshEnabled: () => true,
      exec: async () => {
        throw make ? make() : n++ === 0 ? notFound() : new Error("spawn failed");
      },
    });
    assert.deepEqual(await client.getToken(), { kind: "expired" }, what);
    assert.equal(srv.requests.length, 0, `${what}: a stale copy of the Keychain's login must not be rotated`);
    srv.close();
  }
});

test("macOS does not take a Keychain item it could not read for an absent one", async () => {
  const srv = await mockServer({ "/token": json({ access_token: "NEW", expires_in: 3600 }) });
  const { client } = makeClient(tmpCreds(EXPIRED), srv.base, { platform: "darwin", refreshEnabled: () => true, exec: async () => "not json" });
  assert.deepEqual(await client.getToken(), { kind: "expired" });
  assert.equal(srv.requests.length, 0);
  srv.close();
});

test("every query for the Keychain names /usr/bin/security", async () => {
  const srv = await mockServer();
  const files = [];
  const { client } = makeClient("/nonexistent/creds.json", srv.base, {
    platform: "darwin",
    exec: async (file) => {
      files.push(file);
      throw notFound();
    },
  });
  await client.getToken();
  assert.deepEqual(files, ["/usr/bin/security", "/usr/bin/security"]);
  srv.close();
});

// ── usage API ────────────────────────────────────────────────────────────────

test("fetchUsage sends the expected headers and parses the body", async () => {
  const body = { five_hour: { utilization: 42.5, resets_at: "2026-01-01T00:00:00+00:00" }, seven_day: { utilization: 7 } };
  const srv = await mockServer({ "/usage": json(body) });
  const { client } = makeClient("unused", srv.base);
  assert.deepEqual(await client.fetchUsage("TOK"), body);
  const h = srv.requests[0].headers;
  assert.equal(h.authorization, "Bearer TOK");
  assert.equal(h["anthropic-beta"], "oauth-2025-04-20");
  assert.equal(h["user-agent"], "test-agent/1.0");
  srv.close();
});

test("fetchUsage surfaces HTTP errors by status", async () => {
  const srv = await mockServer({ "/usage": json({}, 429) });
  const { client } = makeClient("unused", srv.base);
  await assert.rejects(client.fetchUsage("TOK"), (e) => e instanceof c.HttpError && e.status === 429 && e.retryAfterMs === undefined);
  srv.close();
});

test("a 429 carries the server's Retry-After, and never its body", async () => {
  const srv = await mockServer({
    "/usage": (_, res) => {
      res.statusCode = 429;
      res.setHeader("retry-after", "90");
      res.end("secret-body");
    },
  });
  const { client } = makeClient("unused", srv.base);
  await assert.rejects(client.fetchUsage("TOK"), (e) => {
    assert.ok(e instanceof c.HttpError);
    assert.equal(e.status, 429);
    assert.equal(e.retryAfterMs, 90_000);
    assert.ok(!e.message.includes("secret-body"));
    return true;
  });
  srv.close();
});

test("a usage answer with neither window in it is an error, not a reading of 0%", async () => {
  for (const body of ["{}", '{"error":"x"}', '{"unrelated":{"utilization":5}}']) {
    const srv = await mockServer({ "/usage": (_, res) => res.end(body) });
    const { client } = makeClient("unused", srv.base);
    await assert.rejects(client.fetchUsage("TOK"), (e) => e instanceof c.BadResponseError, body);
    srv.close();
  }
  for (const body of ['{"five_hour":null}', '{"seven_day":{"utilization":3}}', '{"five_hour":{"utilization":0,"resets_at":null},"seven_day":null}']) {
    const srv = await mockServer({ "/usage": (_, res) => res.end(body) });
    const { client } = makeClient("unused", srv.base);
    assert.deepEqual(await client.fetchUsage("TOK"), JSON.parse(body), `${body} is a reading (an idle account may report no window)`);
    srv.close();
  }
});

test("parseRetryAfter reads seconds or an HTTP date, clamps a long wait, and ignores anything else", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  assert.equal(c.parseRetryAfter("90", now), 90_000);
  assert.equal(c.parseRetryAfter(" 30 ", now), 30_000);
  assert.equal(c.parseRetryAfter("5", now), 5_000, "the shortest wait that counts as a hint");
  assert.equal(c.parseRetryAfter("Thu, 01 Jan 2026 00:03:00 GMT", now), 180_000);
  assert.equal(c.parseRetryAfter("999999", now), 3_600_000, "never parks the bar for hours");
  for (const bad of [undefined, null, "", "soon"]) assert.equal(c.parseRetryAfter(bad, now), undefined, String(bad));
});

test("a Retry-After that asks for no real wait is no hint at all, so the caller backs off by itself", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  // The usage endpoint answers `Retry-After: 0` to every 429, which once became a 5 s wait and no backoff.
  assert.equal(c.parseRetryAfter("0", now), undefined);
  assert.equal(c.parseRetryAfter("4", now), undefined);
  assert.equal(c.parseRetryAfter("Wed, 31 Dec 2025 23:00:00 GMT", now), undefined, "a date in the past");
  assert.equal(c.parseRetryAfter("Thu, 01 Jan 2026 00:00:04 GMT", now), undefined);
});

test("a 429 with Retry-After: 0 carries no wait, so it is not mistaken for a hint", async () => {
  const srv = await mockServer({
    "/usage": (_, res) => {
      res.statusCode = 429;
      res.setHeader("retry-after", "0");
      res.end();
    },
  });
  const { client } = makeClient("unused", srv.base);
  await assert.rejects(client.fetchUsage("TOK"), (e) => e instanceof c.HttpError && e.status === 429 && e.retryAfterMs === undefined);
  srv.close();
});

test("an access token that cannot be a header value reads as an expired login, and fetch never sees it", async () => {
  for (const bad of ["A\nB", "A\r\nX-Evil: 1", "A\u0000B", "A B", "A\u00e9", "", 7, null, ["A"]]) {
    const srv = await mockServer();
    const { client } = makeClient(tmpCreds({ accessToken: bad, refreshToken: "R", expiresAt: NOW + 3_600_000 }), srv.base);
    assert.deepEqual(await client.getToken(), { kind: "expired" }, JSON.stringify(bad));
    assert.equal(srv.requests.length, 0);
    srv.close();
  }
});

test("a malformed access token does not stop a permitted renewal, and the renewed login replaces it", async () => {
  const file = tmpCreds({ accessToken: "A\nB", refreshToken: "R1", expiresAt: NOW + 3_600_000 });
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client } = makeClient(file, srv.base, { refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).claudeAiOauth.accessToken, "NEW");
  srv.close();
});

test("real Claude Code tokens (printable ASCII) pass", async () => {
  const srv = await mockServer();
  const token = "sk-ant-oat01-AbC_dEf-123~456.789=";
  const { client } = makeClient(tmpCreds({ accessToken: token, refreshToken: "R", expiresAt: NOW + 3_600_000 }), srv.base);
  assert.deepEqual(await client.getToken(), { kind: "ok", token });
  srv.close();
});

test("findClientId reads CLIENT_ID from the first extension dir that has it", async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "ext-a-"));
  const withId = fs.mkdtempSync(path.join(os.tmpdir(), "ext-b-"));
  fs.writeFileSync(path.join(withId, "extension.js"), 'x={CLIENT_ID:"9d1c250a-e61b-44d9-88ed-5944d1962f5e",y:1}');
  assert.equal(await c.findClientId([empty, path.join(os.tmpdir(), "nonexistent-ext"), withId]), "9d1c250a-e61b-44d9-88ed-5944d1962f5e");
  assert.equal(await c.findClientId([empty]), undefined);
});

test("claudeCodeDirs lists the folder VS Code knows first, then every installed Claude Code newest first, each once", async () => {
  const exts = fs.mkdtempSync(path.join(os.tmpdir(), "exts-"));
  for (const d of ["anthropic.claude-code-2.9.0", "anthropic.claude-code-2.10.1", "someone.else-1.0.0", "anthropic.claude-code-2.10.0"]) {
    fs.mkdirSync(path.join(exts, d));
  }
  const at = (d) => path.join(exts, d);
  assert.deepEqual(await c.claudeCodeDirs(exts), [at("anthropic.claude-code-2.10.1"), at("anthropic.claude-code-2.10.0"), at("anthropic.claude-code-2.9.0")]);
  assert.deepEqual(
    await c.claudeCodeDirs(exts, at("anthropic.claude-code-2.10.0")),
    [at("anthropic.claude-code-2.10.0"), at("anthropic.claude-code-2.10.1"), at("anthropic.claude-code-2.9.0")],
    "the known folder is not listed twice",
  );
  assert.deepEqual(await c.claudeCodeDirs(path.join(exts, "missing"), "/known"), ["/known"]);
  assert.deepEqual(await c.claudeCodeDirs(path.join(exts, "missing")), []);
});

// The shape of Claude Code's bundle: configurations side by side, each with a suffix; production has an empty one.
const LOCAL = 'CLIENT_ID:"22422756-60c9-4084-8eb7-27705fd5cf9a",DESIGN_CLIENT_ID:"00000000-0000-4000-8000-000000000000",OAUTH_FILE_SUFFIX:"-local-oauth",MCP_PROXY_URL:"http://localhost:8205"';
const PROD = 'CLIENT_ID:"9d1c250a-e61b-44d9-88ed-5944d1962f5e",DESIGN_CLIENT_ID:"59637612-477b-4836-a601-b0589eda7704",OAUTH_FILE_SUFFIX:"",MCP_PROXY_URL:"https://mcp-proxy.example"';
const extDir = (js) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ext-c-"));
  fs.writeFileSync(path.join(d, "extension.js"), js);
  return d;
};

test("findClientId picks the production client id, whatever order the bundle lists its configurations in", async () => {
  const prod = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
  assert.equal(await c.findClientId([extDir(`a={${LOCAL}};b={${PROD}}`)]), prod, "local first (Claude Code 2.1.319)");
  assert.equal(await c.findClientId([extDir(`a={${PROD}};b={${LOCAL}}`)]), prod, "production first");
  assert.equal(await c.findClientId([extDir(`a={${LOCAL}};b={${PROD}};c={${PROD}};d={${LOCAL}}`)]), prod, "each configuration twice");
  assert.equal(await c.findClientId([extDir(`a={${LOCAL}};b={${LOCAL.replace("-local-oauth", "-custom-oauth")}};c={${PROD}}`)]), prod, "any non-empty suffix is not production");
});

test("findClientId never returns a configuration with a suffix, a DESIGN_CLIENT_ID, or nothing at all", async () => {
  const onlyLocal = extDir(`a={${LOCAL}}`);
  assert.equal(await c.findClientId([onlyLocal]), undefined, "only a local configuration");
  const production = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
  assert.equal(await c.findClientId([onlyLocal, extDir(`a={${PROD}}`)]), production, "an older extension directory is tried next");
  assert.equal(await c.findClientId([extDir('a={DESIGN_CLIENT_ID:"59637612-477b-4836-a601-b0589eda7704"}')]), undefined, "DESIGN_CLIENT_ID is not CLIENT_ID");
  assert.equal(await c.findClientId([extDir('a={MY_CLIENT_ID:"59637612-477b-4836-a601-b0589eda7704"}')]), undefined, "nor is any other name that ends the same way");
  assert.equal(await c.findClientId([extDir('a={CLIENT_ID:"not-a-uuid"}')]), undefined);
  assert.equal(await c.findClientId([extDir('x={CLIENT_ID:"9d1c250a-e61b-44d9-88ed-5944d1962f5e"}')]), production, "a bundle that names no suffix at all (an older shape) still works");
});

// ── the test seam ────────────────────────────────────────────────────────────

test("a test host can point the extension at a fake API on this machine", () => {
  const over = c.testOverrides({
    [c.TEST_ENV.usageUrl]: "http://127.0.0.1:4567/api/oauth/usage",
    [c.TEST_ENV.tokenUrl]: "http://localhost:4567/v1/oauth/token",
  });
  assert.equal(over.usageUrl, "http://127.0.0.1:4567/api/oauth/usage");
  assert.equal(over.tokenUrl, "http://localhost:4567/v1/oauth/token");
  assert.equal(over.exec, undefined, "the Keychain is left alone unless asked");
  assert.equal(c.testOverrides({ [c.TEST_ENV.usageUrl]: "http://[::1]:1/x" }).usageUrl, "http://[::1]:1/x");
});

test("with nothing set, the seam changes nothing", () => {
  assert.deepEqual(c.testOverrides({}), {});
  assert.deepEqual(c.testOverrides({ [c.TEST_ENV.usageUrl]: "", [c.TEST_ENV.noKeychain]: "" }), {}, "empty means unset");
});

test("the login can only be sent to the loopback, however the environment is set", () => {
  for (const url of [
    "https://api.anthropic.com/api/oauth/usage",
    "http://api.anthropic.com/api/oauth/usage",
    "https://127.0.0.1:4567/", // not http: the fake API does not speak TLS
    "http://127.0.0.1.evil.example/",
    "http://evil.example/?h=127.0.0.1",
    "not a url",
  ]) {
    for (const name of [c.TEST_ENV.usageUrl, c.TEST_ENV.tokenUrl]) {
      assert.throws(() => c.testOverrides({ [name]: url }), new RegExp(`${name} must be an http URL on 127.0.0.1`), url);
    }
  }
});

test("on macOS, a test host with the Keychain switched off reads and renews the file login like any other platform", async () => {
  // This is what the integration test does on a macOS runner: the seam's stub must read as "the Keychain holds no login".
  const { exec } = c.testOverrides({ [c.TEST_ENV.noKeychain]: "1" });
  const file = tmpCreds(EXPIRED);
  const srv = await mockServer({ "/token": json({ access_token: "NEW", refresh_token: "R2", expires_in: 3600 }) });
  const { client } = makeClient(file, srv.base, { platform: "darwin", exec, refreshEnabled: () => true });
  assert.deepEqual(await client.getToken(), { kind: "ok", token: "NEW" });
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).claudeAiOauth.accessToken, "NEW", "written back to the file");
  srv.close();
});

test("the Keychain switch makes `security` fail without running anything, so a test never reads a real login", async () => {
  const srv = await mockServer();
  const { exec } = c.testOverrides({ [c.TEST_ENV.noKeychain]: "1" });
  const { client } = makeClient(tmpCreds(FRESH), srv.base, { platform: "darwin", exec });
  const token = await client.getToken();
  assert.deepEqual(token, { kind: "ok", token: FRESH.accessToken }, "falls through to the credentials file");
  await assert.rejects(exec("security", ["find-generic-password"]), (e) => /switched off in tests/.test(e.message) && e.code === 44, "and says what a Keychain with no item says");
  srv.close();
});

test("with no login anywhere, macOS says whether the Keychain answered: only one that holds none makes it sure", async () => {
  const srv = await mockServer();
  const missing = path.join(os.tmpdir(), "does-not-exist", "creds.json");
  const at = (exec) => makeClient(missing, srv.base, { platform: "darwin", exec }).client.getToken();
  assert.deepEqual(await at(async () => { throw notFound(); }), { kind: "none" });
  const locked = async () => { throw Object.assign(new Error("User interaction is not allowed."), { code: 36 }); };
  assert.deepEqual(await at(locked), { kind: "none", unsure: true });
  assert.deepEqual(await at(async () => "not a login"), { kind: "none", unsure: true }, "an item it could not read is still an item");
  srv.close();
});

test("a credentials file that is there and cannot be read is not a login that is gone; a missing one, or one with no login in it, is", async () => {
  const srv = await mockServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-creds-"));
  const at = (name, content) => {
    const file = path.join(dir, name);
    if (content !== undefined) fs.writeFileSync(file, content);
    return makeClient(file, srv.base).client.getToken();
  };
  assert.deepEqual(await at("missing.json"), { kind: "none" });
  assert.deepEqual(await at("logged-out.json", JSON.stringify({ mcpOAuth: {} })), { kind: "none" }, "what a logout leaves");
  assert.deepEqual(await at("half-written.json", '{"claudeAiOauth":{"accessTok'), { kind: "none", unsure: true });
  assert.deepEqual(await makeClient(dir, srv.base).client.getToken(), { kind: "none", unsure: true }, "a folder: read fails, and not with ENOENT");
  srv.close();
});

test("the client remembers where it found the login last, for the problem report: a place, never the login", async () => {
  const srv = await mockServer();
  const seen = async (credsPath, over) => {
    const { client } = makeClient(credsPath, srv.base, over);
    assert.equal(client.loginSeen, undefined, "nothing before the first look");
    await client.getToken();
    return client.loginSeen;
  };
  const missing = path.join(os.tmpdir(), "does-not-exist", "creds.json");
  assert.equal(await seen(tmpCreds(FRESH)), "file");
  assert.equal(await seen(missing), "none");
  assert.equal(await seen(missing, { platform: "darwin", exec: async () => keychainJson(FRESH) }), "keychain");
  assert.equal(await seen(tmpCreds(FRESH), { platform: "darwin", exec: async () => { throw notFound(); } }), "file");
  assert.equal(await seen(missing, { platform: "darwin", exec: async () => { throw new Error("locked"); } }), "unsure");
  srv.close();
});

test("a test host's telemetry goes to the loopback or nowhere, like its API", () => {
  const name = c.TEST_ENV.telemetryUrl;
  assert.equal(c.testTelemetryUrl({}), "");
  assert.equal(c.testTelemetryUrl({ [name]: "http://127.0.0.1:4010/v1/event" }), "http://127.0.0.1:4010/v1/event");
  for (const url of ["https://127.0.0.1:4010/v1/event", "http://telemetry.example/v1/event", "http://127.0.0.1.example.com/v1/event", "nonsense"]) {
    assert.throws(() => c.testTelemetryUrl({ [name]: url }), /must be an http URL on 127\.0\.0\.1, localhost or \[::1\]/, url);
  }
});
