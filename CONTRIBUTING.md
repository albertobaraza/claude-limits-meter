# Contributing

The day-to-day workflow. What the extension does is in the [README](README.md), how it behaves in detail in
[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md), and how the code is organised, with every command and what each test
covers, in [CLAUDE.md](CLAUDE.md).

## Setup and running it

```bash
bash scripts/setup.sh
```

It checks Node (24.5+), installs the dependencies and, if [pre-commit](https://pre-commit.com) is installed
(`pipx install pre-commit`), the git hooks. Then, to watch a change work:

- **F5** in VS Code runs the extension in a development window (`.vscode/launch.json`). The status-bar item says `DEV`.
- `./scripts/run.sh` (Docker) starts a VS Code in your browser on http://localhost:8788 with the packaged extension, and
  a mock Claude with a control page on http://localhost:4010 where you change what the usage API answers and the login
  on the machine. Nothing real is involved: no Claude login and no call to Anthropic.
- `npm run package` builds the `.vsix`, to install in your own VS Code with `code --install-extension`.

A change to the logic comes with a test. Code that needs the `vscode` API stays in `src/extension.ts` and stays thin.

## Branching

`main` is the only long-lived branch and **nobody pushes to it**: it is reached by merging a pull request.

- Branch off `main`, as `<issue-id-or-NO-ISSUE>/<short-description>` (`42/keychain-prompt-hint`, `NO-ISSUE/typo-fix`);
  auto mode's batches are `batch/auto-<date>`.
- A branch is a batch: several tasks go on one branch, each in its own commits, and its pull request is opened only
  once CI's checks pass locally. Every merge to `main` is a release, and with Marketplace publishing on, an update every
  user installs; a batch makes it one release instead of several. A branch of its own only for what must ship apart,
  such as an urgent fix.
- Create branches with `--no-track` (`git checkout -b <name> --no-track`), so a later plain `git push` can never land on
  `main`. `scripts/setup.sh` also sets `branch.autoSetupMerge false` for this checkout.
- A commit to `main` and a push to it are blocked by the hooks below, and on GitHub by branch protection
  (`scripts/protect-main.sh`).

## Commit style

A commit's first line is `<type>: <description>`, at most 100 characters. That line is usually the whole message; a body
is allowed and not checked:

```
feat: Keychain login read on macOS
fix: expired token no longer shown as a failure
docs: token renewal explained in the README
```

| Type       | Use for                                                                  |
| ---------- | ------------------------------------------------------------------------ |
| `feat`     | A new feature or capability                                              |
| `fix`      | A bug fix                                                                |
| `docs`     | Documentation-only changes                                               |
| `style`    | Cosmetic changes only (formatting, whitespace), no logic change          |
| `refactor` | Restructuring code without changing its behavior                         |
| `chore`    | Build process, CI, tooling or other maintenance that doesn't touch the extension |
| `test`     | Adding or updating tests                                                 |

Split unrelated concerns into separate commits. A commit for an issue ends with ` (#42)`, which is how its pull request
comes to close the issue. Never add a `Co-Authored-By` trailer. The `commit-msg` hook and CI both check this
(`scripts/check-commit-message.js`).

## Pre-commit hooks

Installed by `scripts/setup.sh`, or a plain `pre-commit install`. `pre-commit run --all-files` runs the commit-stage
ones against everything.

| Hook | Stage | Purpose |
| --- | --- | --- |
| `check-yaml`, `check-json`, `check-merge-conflict`, `check-added-large-files` | commit | Syntax and accident checks |
| `end-of-file-fixer`, `trailing-whitespace` | commit | Whitespace hygiene |
| `no-commit-to-branch` | commit | Blocks direct commits to `main` |
| `commit-message` | commit-msg | The commit style above |
| `no-push-to-main` | push | Blocks a push whose destination is `main`, from any branch |
| `typecheck`, `unit tests` | push | `npm run typecheck`, `npm test` |

## Changelog and releases

A branch that changes `src/` or `package.json` needs a new version and a [`CHANGELOG.md`](CHANGELOG.md) entry before
it is merged; docs, tests and CI changes need neither. CI checks both. The `changelog` skill does it, or by hand:

1. Add an entry directly below the intro of `CHANGELOG.md`, following
   [Keep a Changelog](https://keepachangelog.com/en/1.1.0/):

   ```markdown
   ## [X.Y.Z] - YYYY-MM-DD

   ### Added

   - ...
   ```

   Only the sections (`Added`/`Changed`/`Fixed`/`Removed`) that have bullets, each change described by its effect for a
   user: the Marketplace page shows this file.

2. Bump the version to match, following [SemVer](https://semver.org/spec/v2.0.0.html): **major** for a breaking
   change, **minor** for a new feature, **patch** for anything else. `npm version X.Y.Z --no-git-tag-version` sets it in
   `package-lock.json` too.

3. Commit those files together: `chore: bump version to X.Y.Z and update CHANGELOG`.

Merging it is the release: [docs/RELEASING.md](docs/RELEASING.md).

## Pull requests

Open a pull request against `main`. Each push to it runs CI's whole matrix again (CLAUDE.md, "CI/CD", says what it
checks), so run the checks locally first: the list is "Local gate" in [`.claude/repo.md`](.claude/repo.md).

- **Title:** a plain description of the branch's overall change, under 70 characters.
- **Description:** the `Summary`/`Test plan` [template](.github/pull_request_template.md), for the branch's net effect.
  Keep the test plan to manual verification, skipping what CI covers. Start with a `Resolves #42` line for each issue
  the branch resolves, so GitHub closes them on merge.

## Claude Code

The project carries instructions for Claude Code in [CLAUDE.md](CLAUDE.md) and skills in `.claude/skills/`: `commit`,
`changelog`, `pr`, `ci`, `merge`, `release`, `todo`, `auto`, `run` and `security-audit`. Between them they do every
step above; what they do by themselves and what they never do is in CLAUDE.md, "Conventions". In short: Claude commits
and pushes feature branches and opens pull requests, merges one only when you ask or in auto mode, and never publishes
by hand, which `.claude/settings.json` denies.

- `/auto on` has Claude pick open issues by priority and work them one after another on one batch branch, which becomes
  one pull request, merged when CI is green and nothing in it is left for you to review. What it could not settle
  without you goes into one report, `uncommitted/reports/auto-<date>.md` (ignored by git). `/auto on 42` works that one
  issue, `/auto off` stops, `/auto status` says where it is.
- The `todo` skill turns the entries of a local, untracked `TODO.md` into GitHub issues and clears them from the file.

## Security review

Claude Code's built-in `/security-review` reads only the pending diff, so it cannot ask how the checks we already have
combine into a way in. For that this repo carries Cloudflare's
[`security-audit` skill](https://github.com/cloudflare/security-audit-skill) (MIT) in
[`.claude/skills/security-audit`](.claude/skills/security-audit), an unchanged copy pinned to the upstream commit named in
its [`UPSTREAM.md`](.claude/skills/security-audit/UPSTREAM.md), which also says how to update it. (If the built-in stops
with "ambiguous argument 'origin/HEAD...'", the clone has no remote HEAD: `git remote set-head origin main` sets it.)

**Who is lower-trust here**, which the skill asks before it calls anything a vulnerability:

- the network, and whatever answers for `api.anthropic.com`, `console.anthropic.com` and the telemetry endpoint (a proxy,
  a captive portal), and whoever calls that endpoint, which anyone can;
- the repository open in the window: its `.vscode/settings.json` and files are written by someone other than the user;
- other accounts on a shared machine (who can read the credentials file), and anyone who can open a pull request or run the
  release workflow.

Other extensions and anything else running as the user are not a boundary: they can already read `~/.claude`.
[`CLAUDE.md`](CLAUDE.md) ("Rules that are not negotiable") and [`SECURITY.md`](SECURITY.md) ("In scope") say what we
promise about tokens, and decide what we fix.

**Run `/security-audit` on any branch that touches** `src/claude.ts`, `src/extension.ts`, `src/export.ts`, `src/cli.ts`,
what `src/view.ts` or `src/chart.ts` show from outside, `package.json`'s settings, `.github/workflows/` or `scripts/`,
and point it at the checklists that fit the change. They are in the skill's folder:

| Change | Checklist |
| --- | --- |
| The login: reading the credentials file or the Keychain, writing a renewed one back | [`DESKTOP-MOBILE-AND-LOCAL-IPC.md`](.claude/skills/security-audit/DESKTOP-MOBILE-AND-LOCAL-IPC.md) (local-file and credential-store classes) |
| The requests to Anthropic: the token refresh, the usage call, redirects, what an error or response may carry | [`WEB-PROTOCOL-AND-AUTH.md`](.claude/skills/security-audit/WEB-PROTOCOL-AND-AUTH.md) (token and key exposure; the identity classes mostly do not apply, we are a client) |
| Workflows, `release.yaml`, trusted publishing, Dependabot, the `.vsix` contents (`files` in `package.json`) | [`SUPPLY-CHAIN-AND-RELEASE.md`](.claude/skills/security-audit/SUPPLY-CHAIN-AND-RELEASE.md) (CI, release authorization, plugin trust) |
| The command line: the folder other programs read and leave requests in, the launcher | [`DESKTOP-MOBILE-AND-LOCAL-IPC.md`](.claude/skills/security-audit/DESKTOP-MOBILE-AND-LOCAL-IPC.md) (local-file and local-IPC classes) |
| Text from outside shown in the tooltip, the menu or the charts' page | [`ATTACK-CLASSES.md`](.claude/skills/security-audit/ATTACK-CLASSES.md) (injection), and [`CLIENT-SIDE.md`](.claude/skills/security-audit/CLIENT-SIDE.md) for the charts' webview |

No checklist is ruled out, even those that look far from a VS Code extension: the security review of November 2026
found leads under exactly the ones each repository had said did not apply.

The skill's bar is higher than `SECURITY.md`'s scope, on purpose: a gap that needs a network position, or that is only
missing hardening, comes back as `needs_validation` or not at all. It runs the target's code only inside an OS-enforced
sandbox, and without one it says what it could not check: `npm test` and `npm run test:integration` are how a fix is
proven here. Three of its rules hold for any security review, whatever tool does it:

- **Only confirm a boundary that actually fails.** Name who is lower-trust, what they send, the control that should
  stop them, and what they get. A guess about how it is deployed is a question to check, not a finding.
- **Severity needs impact.** It cannot be higher than what was shown, and harm only to the person who caused it is not
  a vulnerability.
- **A missing defence-in-depth layer is not a finding.** A mutable dependency, a missing header or a best practice not
  followed is only one when it opens a path that ends somewhere that matters.

**A full audit** (ask Claude to "security audit this codebase": the skill's six-phase run over the whole repo) is
costly: not for every PR. The `quick` profile fits a repo this size. Run it again after a big change to the attack
surface, such as a new request, a new place the login is written, or a change to the release workflow. Its output stays
in `~/security-audit-skill/claude-limits-meter/`, outside the repo and never committed: keep that folder between runs,
since each run reads the last one's ledger and goes after what it missed. Confirmed findings become issues of their
own; the ones it cannot settle (`needs_validation`) become questions.
