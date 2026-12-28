# The telemetry endpoint

Claude Limits Meter sends anonymous diagnostics (the README's
[Privacy and security](../README.md#privacy-and-security) says when, and how to switch them off). This folder is the
whole of what receives them: one file, [`server.js`](server.js), with no dependencies, run on Cloud Run. It is not part
of the extension's package.

## What it stores

One line per event, and nothing else:

```json
{"severity":"INFO","message":"daily darwin ok","telemetry":1,"v":1,"event":"daily","extension":"0.14.0","vscode":"1.125.0","platform":"darwin","arch":"arm64","remote":"none","login":"keychain","status":"ok","settings":{"showWeekly":true,"showResetTime":false,"clockTime":false,"checkWhenUnfocused":false,"refreshExpiredToken":false,"commandLine":false,"customInterval":false}}
```

- `event`: `daily`, the first check of the day on a machine, or `problem`, a failure that day's events had not told.
- `login`: where the Claude Code login was found (`keychain`, `file`, `none`, `unsure`). Never the login.
- `status`, and for an error its kind (`http-500`, `timeout`, `network-ECONNREFUSED`, `other`). Never its text.
- `settings`: which settings are not at their default, as yes or no.

Every field is checked against a fixed list of values (`validate` in `server.js`), and the line is built from those
lists, so a field nobody listed, or a value outside its list, is never stored. There is no token, no fingerprint of the
login, no usage number, no path, no name, no free text, and no identifier of a person, a machine or an installation.
The server does not write the caller's address or any header, and the deploy script keeps Cloud Run's own request log,
which does hold the address, out of storage. Entries are deleted after 30 days, Cloud Logging's default.

## Deploying it

One script, [`deploy.sh`](deploy.sh), does all of it with `my-gcp`, the owner's own tool for Cloud Run (a private
repository, wanted as a checkout beside this one, or wherever `MY_GCP_PATH` says), signed in to `gcloud`.
[`deploy.env`](deploy.env) says where and how: the project, the region, the budget. What names the owner's own accounts is not in it: the billing account, the project of the shared budget guard and the
organisation's folder, kept in `telemetry/.env`, which is never committed.

The one thing no script makes is the billing account: this project has one of its own, made in the console, so that a
guard that unlinks billing can only ever reach this project. Its id is what the first run is given:

```bash
telemetry/deploy.sh XXXXXX-XXXXXX-XXXXXX      # the first time: keeps the id in telemetry/.env
telemetry/deploy.sh                           # every time after, which is also how a change to the server is deployed
```

It creates what is not there yet and leaves what is:

- the project, linked to its billing account, and the services Cloud Run needs;
- the two accounts the server runs and is built as, which hold nothing else in the project;
- the budget, which is a limit: when the project has spent it, the guard unlinks its billing and the endpoint stops
  answering. The extension never waits for it and never tries again, so its users notice nothing;
- the guard's right to read that budget, the first time (`my-gcp guard`), without which nothing is deployed;
- the project's place in the folder of the organisation's public services, where there is one (`PROJECT_FOLDER_ID` in
  `telemetry/.env`): an organisation that allows no grant to anyone outside it would otherwise answer 403 for the server;
- the exclusion that keeps the request log out of storage. It takes a few minutes to hold, so a request made in the
  minutes after the very first setup may still be kept;
- the server, built from this folder: no instance while nobody calls and one at most.

It ends by sending the server an event that is not one, to see that it is the server that refuses it, and by printing
the address, which goes into `TELEMETRY_URL` in [`src/telemetry.ts`](../src/telemetry.ts): while it
is empty the extension sends nothing.

At this size it should stay inside the free allowances of Cloud Run, Cloud Build, Artifact Registry and Cloud Logging;
check the current prices. `telemetry/deploy.sh logs -f` follows the service.

## Reading the events

In the project's Logs Explorer:

```
resource.type="cloud_run_revision" AND jsonPayload.telemetry=1
```

Narrow it with the event's own fields, such as `jsonPayload.platform="darwin"` or `jsonPayload.status!="ok"`. Since
there is one `daily` event per machine and day, the `daily` events of a day count the machines that used the extension
that day.

## Changing what is collected

An event is defined twice, on purpose: `telemetryEvent` in `src/telemetry.ts` builds it and `validate` here accepts it.
A unit test (`test/unit/telemetry.test.js`) sends every event the extension can build through this server, so the two
cannot drift apart unnoticed. A new field means a change to both, to the README's list of what is sent, and to the
changelog: what leaves a user's machine is never widened quietly.
