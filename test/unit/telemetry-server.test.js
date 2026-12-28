// The telemetry endpoint (telemetry/server.js): what it stores, and all it refuses.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer, validate, MAX_BODY_BYTES } = require("../../telemetry/server.js");

const EVENT = {
  v: 1,
  event: "daily",
  extension: "0.14.0",
  vscode: "1.125.0",
  platform: "darwin",
  arch: "arm64",
  remote: "none",
  login: "keychain",
  status: "ok",
  settings: { showWeekly: true, showResetTime: false, clockTime: false, checkWhenUnfocused: false, refreshExpiredToken: false, commandLine: false, customInterval: false },
};

/** The server on a free port, with the lines it would store. */
async function start(t) {
  const lines = [];
  const server = createServer((line) => lines.push(line));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (body, path = "/v1/event") =>
    fetch(url + path, { method: "POST", headers: { "content-type": "application/json", "user-agent": "tester/1.0", "x-forwarded-for": "203.0.113.7" }, body });
  return { lines, url, post };
}

test("an event is stored as one line of JSON, with nothing about who sent it", async (t) => {
  const { lines, post } = await start(t);
  const res = await post(JSON.stringify(EVENT));
  assert.equal(res.status, 204);
  assert.equal(await res.text(), "");
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), { severity: "INFO", message: "daily darwin ok", telemetry: 1, ...EVENT });
  assert.doesNotMatch(lines[0], /203\.0\.113\.7|tester|127\.0\.0\.1|user-agent/, "no address and no header");
});

test("an error's kind is stored with an error, and only then", () => {
  const failed = { ...EVENT, event: "problem", status: "error" };
  for (const error of ["http-500", "timeout", "network", "network-ECONNREFUSED", "other"]) {
    assert.deepEqual(validate({ ...failed, error }), { ...failed, error });
  }
  assert.equal(validate({ ...EVENT, error: "http-500" }), undefined, "ok has no error");
  for (const error of ["HTTP 500", "http-5000", "network-econnrefused", "Could not read /home/ana/.claude", "", 500]) {
    assert.equal(validate({ ...failed, error }), undefined, String(error));
  }
});

test("what is stored is rebuilt from the lists: a field nobody listed never reaches the log", async (t) => {
  const { lines, post } = await start(t);
  const extra = { ...EVENT, token: "sk-ant-oat01-SECRET", user: "ana", settings: { ...EVENT.settings, clientId: "9d1c250a" }, path: "/home/ana" };
  assert.equal((await post(JSON.stringify(extra))).status, 204);
  assert.deepEqual(JSON.parse(lines[0]), { severity: "INFO", message: "daily darwin ok", telemetry: 1, ...EVENT });
  assert.doesNotMatch(lines[0], /SECRET|ana|9d1c250a/);
});

test("anything that is not exactly an event is refused, and nothing is stored", async (t) => {
  const { lines, post } = await start(t);
  const wrong = [
    { ...EVENT, v: 2 },
    { ...EVENT, event: "hello" },
    { ...EVENT, platform: "linux; rm -rf" },
    { ...EVENT, arch: "x86" },
    { ...EVENT, remote: "my-server.example.com" },
    { ...EVENT, login: "/Users/ana/.claude/.credentials.json" },
    { ...EVENT, status: "loading" },
    { ...EVENT, extension: "0.14.0 <script>" },
    { ...EVENT, vscode: 1.125 },
    { ...EVENT, settings: { ...EVENT.settings, showWeekly: "yes" } },
    { ...EVENT, settings: [] },
    { ...EVENT, settings: undefined },
    [EVENT],
    null,
    "daily",
  ];
  for (const body of wrong) assert.equal((await post(JSON.stringify(body))).status, 400, JSON.stringify(body));
  assert.equal((await post("{not json")).status, 400);
  assert.equal((await post("")).status, 400);
  assert.deepEqual(lines, []);
});

test("a body longer than an event can be is refused without being read as one", async (t) => {
  const { lines, post } = await start(t);
  const long = JSON.stringify({ ...EVENT, padding: "x".repeat(MAX_BODY_BYTES) });
  assert.equal((await post(long)).status, 413);
  assert.deepEqual(lines, []);
});

test("there is one address and one method: nothing else answers, and nothing can be read back", async (t) => {
  const { lines, url, post } = await start(t);
  assert.equal((await post(JSON.stringify(EVENT), "/")).status, 404);
  assert.equal((await post(JSON.stringify(EVENT), "/v1/event?x=1")).status, 404);
  assert.equal((await post(JSON.stringify(EVENT), "/v1/events")).status, 404);
  for (const method of ["GET", "PUT", "DELETE"]) assert.equal((await fetch(`${url}/v1/event`, { method })).status, 405, method);
  assert.deepEqual(lines, []);
});
