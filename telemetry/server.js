// The telemetry endpoint of Claude Limits Meter: one small HTTP server with no dependencies, made for Cloud Run.
//
// It takes one thing, `POST /v1/event` with a JSON event (src/telemetry.ts builds it), and writes the event as one line
// of JSON to stdout, which Cloud Logging stores. There is no database. What it writes is rebuilt field by field from
// fixed lists of values (`validate`), so nothing an event's sender made up is ever stored: no free text, no path, no
// name. It never writes the caller's address or any header, and README.md says how the platform's own request log,
// which does hold the address, is switched off.
"use strict";

const http = require("node:http");

/** An event is a few hundred bytes; anything longer is not one. */
const MAX_BODY_BYTES = 2048;

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const ERROR = /^(http-\d{3}|timeout|network(-[A-Z0-9_]{2,40})?|other)$/;
const VALUES = {
  event: ["daily", "problem"],
  platform: ["linux", "darwin", "win32", "other"],
  arch: ["x64", "arm64", "other"],
  remote: ["none", "wsl", "ssh-remote", "dev-container", "attached-container", "codespaces", "tunnel", "other"],
  login: ["keychain", "file", "none", "unsure"],
  status: ["ok", "noCreds", "expired", "rateLimited", "error"],
};
const SETTINGS = ["showWeekly", "showResetTime", "clockTime", "checkWhenUnfocused", "refreshExpiredToken", "commandLine", "customInterval"];

/**
 * The event as it is stored, or `undefined` for anything that is not exactly an event. The result is built here from
 * the values the lists allow, so a field nobody listed, or a value outside its list, cannot reach the log.
 */
function validate(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input) || input.v !== 1) return undefined;
  const event = { v: 1 };
  for (const [field, allowed] of Object.entries(VALUES)) {
    if (!allowed.includes(input[field])) return undefined;
    event[field] = input[field];
  }
  for (const field of ["extension", "vscode"]) {
    if (typeof input[field] !== "string" || !VERSION.test(input[field])) return undefined;
    event[field] = input[field];
  }
  if (input.error !== undefined) {
    if (event.status !== "error" || typeof input.error !== "string" || !ERROR.test(input.error)) return undefined;
    event.error = input.error;
  }
  const settings = input.settings;
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return undefined;
  event.settings = {};
  for (const name of SETTINGS) {
    if (typeof settings[name] !== "boolean") return undefined;
    event.settings[name] = settings[name];
  }
  return event;
}

/** The request's body as text, or `undefined` once it is longer than an event can be. */
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on("end", () => resolve(size <= MAX_BODY_BYTES ? Buffer.concat(chunks).toString("utf8") : undefined));
    req.on("error", () => resolve(undefined));
  });
}

/**
 * The server. `write` takes the line to store: stdout on Cloud Run, where a line of JSON becomes a structured log entry
 * (`jsonPayload.telemetry = 1` finds them all).
 */
function createServer(write = (line) => process.stdout.write(`${line}\n`)) {
  return http.createServer(async (req, res) => {
    const answer = (status) => res.writeHead(status, { "cache-control": "no-store" }).end();
    if (req.url !== "/v1/event") return answer(404);
    if (req.method !== "POST") return answer(405);
    const body = await readBody(req);
    if (body === undefined) return answer(413);
    let event;
    try {
      event = validate(JSON.parse(body));
    } catch {
      // not JSON: not an event
    }
    if (!event) return answer(400);
    write(JSON.stringify({ severity: "INFO", message: `${event.event} ${event.platform} ${event.status}`, telemetry: 1, ...event }));
    return answer(204);
  });
}

module.exports = { createServer, validate, MAX_BODY_BYTES };

if (require.main === module) createServer().listen(Number(process.env.PORT) || 8080);
