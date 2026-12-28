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

It needs the `gcloud` command, signed in with an account that may create projects, and a project id nobody in Google
Cloud has taken:

```bash
gcloud auth login
telemetry/deploy.sh <project-id>          # europe-west1; a second argument names another region
```

The script creates what is not there yet and leaves what is, so it is also how a change to the server is deployed:

1. The project, one of its own, and its billing: Cloud Run needs a billing account even inside the free allowances.
   With several open accounts it stops and lists them; `BILLING_ACCOUNT=<id>` in front names the one.
2. The services Cloud Run needs, and the server, built from this folder: no instance while nobody calls and one at
   most, so a flood of requests cannot run up a bill.
3. The exclusion that keeps the request log out of storage.
4. A budget alert: a mail to the billing account's administrators at half of 5 a month, in the account's currency, and
   at all of it (`BUDGET=<amount>` for another, `BUDGET=0` for none). It warns and stops nothing.

It ends by printing the address, which goes into `TELEMETRY_URL` in [`src/telemetry.ts`](../src/telemetry.ts): while it
is empty the extension sends nothing.

At this size it should stay inside the free allowances of Cloud Run, Cloud Build, Artifact Registry and Cloud Logging;
check the current prices.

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
