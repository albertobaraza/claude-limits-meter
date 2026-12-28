# CLAUDE.md

## What this repo is

An unofficial VS Code extension that shows a Claude Code login's **5-hour session** and **7-day weekly** usage in the
status bar (`README.md` has the user-facing description). It reads Claude Code's own login (a credentials file, or the
macOS Keychain) and asks Anthropic's undocumented `/api/oauth/usage` endpoint for the numbers. It is a small,
dependency-free TypeScript extension: there is no runtime dependency, and the one server it has, the telemetry endpoint in
`telemetry/`, never sees a login. Keeping it that way is part of its security story.

## Setup

```bash
bash scripts/setup.sh      # checks Node (24.5+), installs dependencies and the git hooks
```

## Commands

```bash
npm run compile            # tsc -> out/
npm run typecheck          # tsc --noEmit
npm test                   # unit tests (node:test, no VS Code needed); also what the pre-push hook runs
npm run test:coverage      # the same with the coverage gate CI enforces (90% lines, 85% branches, 80% functions)
npm run test:package       # what `vsce package` would ship: exactly the files it should, nothing else
xvfb-run -a npm run test:integration   # loads the extension in a real VS Code against a fake Claude API (drop xvfb-run
                                       # off Linux); VSCODE_VERSION=1.125.0 for the oldest supported version. Both this
                                       # and test:ui remove older VS Code downloads from .vscode-test (pruneDownloads)
xvfb-run -a -s "-screen 0 1280x800x24" npm run test:ui   # installs the packaged .vsix and drives the real window
                                                         # (Playwright); screenshots in .vscode-test/screenshots
npm run test:integration:docker        # both of the above in a clean Linux container (no mounts, so no login to see)
npm run package            # builds claude-limits-meter-<version>.vsix
npm run smoke              # one read-only request to the real usage endpoint with this machine's login; prints no token
node scripts/banner.js     # redraws the README's banner (docs/images/banner.png) from banner.html; needs a Chromium
./scripts/run.sh           # the live environment: VS Code in a browser (:8788) with the packaged extension, and a mock
                           # Claude (:4010) with a control page; Ctrl+C stops it. Blocks: run it in the background.
```

To see a change working, open the folder in VS Code and press **F5** (`.vscode/launch.json`), or use the `run` skill.
Running from a VS Code terminal puts `VSCODE_*` variables and `ELECTRON_RUN_AS_NODE` in the environment; the test
runners strip them (`cleanEnv` in `test/integration/common.js`). One of them, `VSCODE_IPC_HOOK_CLI`, makes the `code`
command forward to the VS Code of that terminal: **never run `code --install-extension` (or any `code` CLI command)
from here without stripping them first**, or it installs into the developer's own VS Code.

## Architecture

Fourteen modules in `src/`, all but `extension.ts` free of any `vscode` import, so plain node tests them. Each one's
header comment says what it holds and why; this is the map:

- **`claude.ts`**: the login (macOS Keychain, then `~/.claude/.credentials.json`; the file only on Linux, Windows, WSL
  and remote hosts), the opt-in token renewal, the usage request, and finding Claude Code's OAuth client id.
  `ClaudeClient` takes every environment-dependent thing (paths, URLs, platform, `exec`, clock) as an option, which is
  how the tests run it against a mock server and a stubbed `security` command.
- **`state.ts`**: the `State`, a union by `status` (`loading | ok | noCreds | expired | rateLimited | error`), and
  `check()`, which turns one request into the next state and never throws. Also how soon anybody may check again
  (`CHECK_GAP_MS`, `checkAllowedAt`) and what a window takes from the others without a request (`adoptShared`,
  `followShared`).
- **`shared.ts`**: what the windows of one machine tell each other: a JSON file in the extension's storage folder with
  the last reading, the charts' history and the end of a 429 wait, keyed by `loginId` (a truncated SHA-256 of the access
  token), and `watchFile()`. Best effort: a failure reads as "nothing known".
- **`history.ts`**: the readings of the current 5-hour and 7-day windows, for the charts. Bounded: a window's are dropped
  when Claude reports a new one. `carriedOver()` is what survives a renewed token.
- **`breakdown.ts`**: what a reading says about the week beyond its total (limits by model, usage by product). Optional
  and undocumented, so anything not in the shape it reads is left out.
- **`chart.ts`**: the history and the breakdown as a page of SVG. No script, and a Content-Security-Policy that allows
  only its one style block, by nonce: sizes and colours are SVG attributes and classes, never a `style` attribute.
- **`view.ts`**: a `State` as status-bar text, tooltip Markdown and click-menu entries. Pure strings.
- **`format.ts`**: how numbers and times are written, shared by the view, the charts and the command line. `resetMs` is
  the one place a reset Claude reported is parsed.
- **`util.ts`**: `isObject`/`isNumber` for untrusted JSON, and `replaceFile` (write-then-rename under an unguessable
  name, tried again while Windows holds the file open). Node built-ins only.
- **`export.ts`**: what other programs may read and ask for once the user switched on `commandLine`: `stateDir()` (the
  platform's state folder, not VS Code's storage) and `UsageExport`, its files: `usage.json`, `refresh-request`, the
  launcher `claude-limits.cjs`, and `holders/`, which keeps one profile from removing the folder under another's windows.
- **`cli.ts`**: the `claude-limits` command, shipped as `out/cli.js`: prints the reading and answers with its exit
  status (0 room, 1 a limit is reached, 2 cannot tell). `run()` takes the folder, the clock and the streams as
  arguments, which is how the tests drive it.
- **`report.ts`**: *Report a Problem*'s Markdown: versions, the system, where the login was found, the state, the
  settings and the last log lines, with the home folder written `~` and no usage numbers. It sends nothing.
- **`telemetry.ts`**: the anonymous event (system, versions, where the login was found, whether a check worked), when
  one is due (once a day, and once per new failure), when sending is allowed, and the sender. `TELEMETRY_URL` is the
  endpoint in `telemetry/`: a dependency-free server on Cloud Run, not in the package, which the owner deploys by hand
  with `telemetry/deploy.sh` (`telemetry/README.md`).
- **`extension.ts`**: the VS Code glue only: the status-bar item, the timer (skipped while the window is unfocused unless `checkWhenUnfocused` is on), the
  charts' webview tab and view, the commands, the settings and answering a program's request. Keep logic out of it: it
  is covered by the integration test, not the unit tests.

`extensionKind` is `workspace`: the extension must run where Claude Code's login is (WSL, Remote-SSH, a container), not on
the UI side.

### Rules that are not negotiable

- **Never log, display or put a token in an error.** `HttpError` carries a status code and no response body, on purpose.
  The Output channel shows messages, never credentials.
- **Never write to the macOS Keychain, and never renew a Keychain login.** Refresh tokens rotate; renewing without being
  able to store the new one logs Claude Code out. Renewal (`refreshExpiredToken`) is off by default and file-only.
- **If a renewed login cannot be written back, keep it in memory and warn**: the old refresh token is already dead.
- **The login is re-read on every check**, so a token Claude Code renewed meanwhile is picked up with no action here.
- **The shared file holds no token**, only readings, a wait and `loginId` (a one-way fingerprint). A record is used only
  for the login it was written for, and a bad file is read as empty. Keep it that way: it is not a place for credentials.
  The one thing that crosses a change of token is the charts' history, and only through `carriedOver`: a window's series
  is kept when that window resets at the very time the new token's reading gives and its usage has not gone down, which is
  how a renewal is told from another account. The reading on the status bar never crosses.
- **The charts never cause a request.** They draw only the readings the existing checks took (the timer, Refresh Now, a
  program's request), so a stretch nobody checked is a gap, drawn as one (dotted) once it is long enough to see: 2% of
  the window. Opening, showing or redrawing the charts reads the shared file and nothing else. The timer runs while a
  window is focused; `checkWhenUnfocused` (off by default) keeps it going in one that is not (`timerChecks` in
  `state.ts`), and that is the status bar's check, not the charts'.
- **The command line never touches a login.** `export.ts` and `cli.ts` do not import `claude.ts`, only `format.ts` and
  `util.ts` (a unit test reads their `require`s), the usage file has no `loginId`, and the only thing a program can make the extension do is one ordinary
  check, a minute after the last one at the earliest (`checkAllowedAt` with `CHECK_GAP_MS.request`) and never during a 429 wait. `commandLine` is
  read from User settings only, like renewal: it makes the extension write outside its storage folder.
- **No runtime dependencies.** `devDependencies` only. A new runtime dependency needs a reason in the PR.
- **The only hosts contacted** are `api.anthropic.com` (usage), when renewal is on `console.anthropic.com`, and the
  telemetry endpoint (`TELEMETRY_URL`), which never gets a token. The two links out, *Open Usage in Browser* and *Report
  a Problem*, hand a fixed address (`USAGE_PAGE_URL` in `view.ts`, `ISSUES_URL` in `report.ts`) to the user's browser
  through `vscode.env.openExternal`: the extension never requests those pages and adds nothing to the address. The report
  is pasted by the user, never sent from here. `README.md` ("Privacy and security") says so; change one, change the other.
- **Telemetry carries nothing of the user.** An event is built field by field from fixed lists (`telemetryEvent`) and
  the endpoint accepts nothing else (`validate` in `telemetry/server.js`; a unit test sends every event the one can build
  through the other): no token, no `loginId`, no usage number, no path, no name, no free text, and no identifier of a
  user, a machine or an installation. Nothing is sent before the notice has been up ten minutes, while VS Code's
  own telemetry is not on (`vscode.env.isTelemetryEnabled`), or with `claudeLimitsMeter.telemetry` off (User settings
  only); a development build sends to nobody, and a test host only to the loopback. A new field changes the server, the README's list and the changelog with it: what
  leaves a machine is never widened quietly.
- **Only a test host may redirect those hosts, and only to the loopback.** `TEST_ENV` (`claude.ts`) names the
  environment variables the integration test sets to point the extension at its fake API; `extension.ts` reads them only
  when `context.extensionMode === Test`, and `testOverrides` throws on any URL that is not `http://` on `127.0.0.1`,
  `localhost` or `[::1]`. The installed extension has no setting or variable that changes where a token goes. The same
  rule holds for `activate()`'s return value (`TestApi`): `undefined` in Production.
- Anything shown from an error, and any name Claude gave (a model's, a product's), goes through `escapeMarkdown` (the
  tooltip is trusted Markdown with command links).
- Windows and macOS are first-class: no shell-outs except `security` through `execFile` (no shell), paths through
  `path`, and no assumption about file modes (`chmod` is a no-op on Windows).

### Tests

Every module but `extension.ts` is unit-tested, and a change to one comes with a test: the coverage gate in CI fails
below the thresholds. There is no linter: `tsc` in strict mode is the static check.

- **`test/unit/`** mirrors `src/` and `scripts/`, and runs against the compiled `out/`. A unit test starts a child
  process only through `child.js`, which kills it after 30 s: a synchronous child that hangs would stall CI until the job
  is cancelled, naming no test.
- **`test/integration/`**, the real VS Code: `run.js` starts it with a throwaway HOME and a fake Claude API
  (`fake-api.js`, steered over HTTP by the suite), and `suite.js` runs inside the extension host with no framework,
  walking the one live extension through the states the API can put it in (no login, 200, 429, 401, 500, renewal, another
  window's reading or 429, a program's request, the telemetry notice and its events). It reads the status-bar item through `TestApi`, whose `checkNow()`
  forgets the shared file unless told not to (the suite plays another window by writing it, and a program by leaving a
  request), and under a check that fails it prints what the extension logged meanwhile (`TestApi.logLines`): CI keeps no
  Output channel. It writes fake logins only inside the throwaway HOME (`assertThrowaway` in `common.js`), and `homeEnv`
  puts the command line's folder inside it on every system.
- **`test/ui/`** installs the packaged `.vsix` and drives the real window with `playwright-core`. That is a Production
  build (no DEV marker, no `TestApi`), so it covers only the states that need no network: no login and an expired one.
  `test/ui/Dockerfile` is the clean room for both real-VS-Code tests.
- **`test/live/`** is not a test but the same pieces made to look at: `scripts/run.sh` starts `compose.yml`, code-server
  with the packaged `.vsix` and `mock/`, the fake API over TLS under the real hostnames (compose network aliases, trusted
  through `NODE_EXTRA_CA_CERTS`) with a control page. The extension there is the unmodified Production build, so it needs
  none of the test seam. It shares nothing with the host but two loopback ports: never mount `~/.claude` into it.

## Conventions

- The `commit` skill commits and pushes the feature branch, the `changelog` skill pushes its
  commit, and the `pr` skill rebases the branch onto `main` if it is behind, runs the
  `changelog` skill itself when CI's changelog check would fail without it, runs the local gate, and opens or
  refreshes the pull request. They stop only for an **anomaly**, listed in
  `.claude/skills/commit/SKILL.md` (a rebase conflict that is not mechanical is one). Claude
  never pushes to `main` or from a branch that tracks it, never force-pushes (bar
  `--force-with-lease` right after that rebase), never skips hooks, never amends a pushed commit,
  and merges a pull request (a merge releases, and with Marketplace publishing on, reaches every user) only through
  the `merge` skill: when the user asks for it in the session, or in auto mode as below. Claude never publishes by
  hand (`vsce publish`, `npm publish`), which `.claude/settings.json` denies.
  **Nobody pushes to `main`**: it is reached by merging a pull request (the `no-push-to-main` and
  `no-commit-to-branch` hooks, and on GitHub the branch protection `scripts/protect-main.sh` sets).
- **A branch is a batch, and its CI runs once.** CI runs on every pull request event (opening one, each push to it, each
  rebase) across three systems and four VS Code setups, and every merge is a release. So several tasks go on one
  branch, each in its own commits (ending `(#N)` when they are an issue's), and a pull request is opened, or pushed to,
  only once the `pr` skill's local gate (CI's checks, run locally) passes. A branch of its own only for work that must
  ship apart, such as an urgent fix.
- **The generic skills** (`commit`, `changelog`, `pr`, `ci`, `merge`, `todo`, `auto`) are the same file in every repo, copied from
  the owner's template (`.claude/skills/template.json` holds their checksums): change them there, never here. What is this repo's own (its board, how its
  version is set, the local gate, what a merge starts) is in [`.claude/repo.md`](.claude/repo.md).
- **Auto mode**, which the user switches on with `/auto on` and which is on only while the flag file
  named in `.claude/skills/auto/SKILL.md` exists, adds the picking: Claude takes issues by priority
  and works them one after another on one batch branch, which becomes one pull request when the loop is about to stop
  (or at a cap, `--batch N`), which it merges, and follows the release, when CI is green and nothing in it is left to
  review; a release that fails stops the loop. A choice of the user's that can wait goes
  on with Claude's recommendation and is noted to review together; an issue that cannot go on
  without the user is parked with its question, never asked directly, and the loop goes on with the
  other issues. Either way it goes into the run's one report, in `uncommitted/reports/` (Summary,
  then Open points by issue). A number after it (`/auto on 42`) is the issue to resolve, that one
  alone, and never a count of issues.
- **`!N` is a pull request, `#N` an issue**, in what Claude writes to the owner: replies, the auto report, the skills'
  own text (`!45`, `#28`). GitHub's own syntax keeps `#`, since GitHub only links that: a commit subject's `(#N)`, a
  pull request's `Resolves #N`, and anything written into an issue, a pull request or a comment on GitHub.
- Contribution workflow (branch names, commit style, hooks, changelog, PRs) is in
  [CONTRIBUTING.md](CONTRIBUTING.md): follow it instead of improvising. Never add a `Co-Authored-By` trailer.

## CI/CD

- `.github/workflows/test.yaml`, on every PR: typecheck and unit tests on Linux, macOS and Windows; on Linux also the
  coverage gate, the package-contents check and `npm audit` (high and up); the integration test in a real VS Code
  (1.125.0 and stable on Linux, stable on macOS and Windows); and the UI test of the packaged `.vsix` on Linux.
- `.github/workflows/ci.yml`, on PRs to `main`: `package.json`'s version matches the top `CHANGELOG.md` entry, and a
  change to `src/` or `package.json` has a version no release has used and a changelog entry
  (`scripts/release-metadata.js`); every commit's first line is a conventional `<type>: <description>` (`scripts/check-commit-message.js`); the
  pre-commit hygiene hooks; `actionlint` over the workflows; and a Gitleaks scan of the full history.
- `.github/workflows/release.yaml`, on push to `main`: the GitHub release of a version that has none and, while the
  `PUBLISH_TO_MARKETPLACE` variable is `true`, the Marketplace (`docs/RELEASING.md`). It does not test again: `main`
  takes only a PR whose required checks passed on a branch up to date with `main`. Keep the `CHECKS` of
  `scripts/protect-main.sh` equal to the job names of `test.yaml` and `ci.yml`, or a check is not enforced and nothing
  else catches it.
- `.github/dependabot.yml`: one weekly PR covering npm and the workflow actions.

`CHANGELOG.md` is shown on the Marketplace page, so it is written for users, not for developers.
