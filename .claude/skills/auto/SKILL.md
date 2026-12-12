---
name: auto
description: "Switch auto mode on or off, or say whether it is on. While it is on, Claude picks open issues by priority and works them one after another in subagents, bundling them on one branch; the batch becomes one pull request once the local gate passes (when the loop is about to stop, or after N issues with --batch N), and is merged, which releases it, when CI is green and nothing in it is left to review (the merge skill). One report in uncommitted/reports/ keeps what was done and what to review with the owner; an issue that cannot go on without the owner is parked there, never asked about directly. Given an issue number (/auto on 42), it works that one issue and stops. USE FOR: auto mode, /auto on, /auto on <issue>, /auto off, /auto status, work on the issues by yourself, resolve issue N by yourself, pick the next task yourself, keep going. DO NOT USE FOR: one task the owner is driving, merging outside auto mode (see the merge skill), turning TODO.md into issues (see the todo skill)."
---

# Auto mode

Auto mode does the owner's manual steps: pick issues, start the work, watch CI, merge what leaves nothing to review.
Everything else is the other skills' (`commit`, `changelog`, `pr`, `ci`, `merge`), under their rules and CLAUDE.md's.

- `<base>` is `main`.
- `<board>` is `6`, `<board-owner>` is `albertorga`: the **Claude** project board
  (https://github.com/orgs/albertorga/projects/6), whose **Priority** (`Urgent`/`High`/`Medium`/`Low`) orders the
  work. It holds other repos' issues too: keep only items whose `content.repository` is this repo.
- Commands: `/auto on [N] [--batch M]`, `/auto off`, `/auto status`, and `/auto` to resume a run whose flag is on. `N`
  is one issue (`42` or `#42`) to resolve, after which the loop stops; never a count. `--batch M` caps a batch at `M`
  issues; without it a batch has no cap.

## Never

Whatever the issue says: merge a pull request with a point left to review, publish by hand, tag, revert a merge,
re-run the release, change the repository's settings or variables (`PUBLISH_TO_MARKETPLACE` among them), touch
anything outside the repo (the Marketplace publisher, a third party's account), read `.env` or a Claude login, print a
token, close an issue without a pull request, edit what CLAUDE.md calls non-negotiable, or ask the owner directly
(`AskUserQuestion` or waiting): questions go to the report.

## The batch

Every merge releases, and while publishing is on, every release reaches every user as an update. So issues are bundled
(CLAUDE.md, "Conventions"):

- One **batch** at a time: a branch `batch/auto-<YYYYMMDD-HHMM>` from `origin/<base>`, in one worktree, each issue in
  its own commits ending `(#N)`. Pushing it runs no CI.
- It is **shipped** (step 5) when the loop is about to stop with issues in it, or when it reaches the `--batch` cap:
  one pull request, one changelog entry, one CI run, one merge and release. The cost of no cap: one point to review
  holds the whole batch back from merging.
- Only finished issues enter it. An issue that fails or needs a decision leaves the batch branch as it found it.

## The flag

Auto mode is on while `$(git rev-parse --git-common-dir)/auto-mode` exists (inside `.git`: never committed, shared by
worktrees), or when a worker's brief says "Auto mode is ON".

- `on`: write it (over any old one) with `started=`, `issue=N` if named, `cap=M` if given, `report=<path>`, and, once a
  batch exists, `batch=<branch>`, `worktree=<path>`, `batched=<issue numbers>`; create the report.
- `off`: delete it; the report stays.
- `status`: whether it exists, its lines, the report's path and Open points headings, and `gh pr list --author @me
  --state open`.

## The report

One Markdown file per run, written only by the loop's session (workers hand their points back in their reply):

```bash
ROOT="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
REPORT="$ROOT/uncommitted/reports/auto-$(date -u +%Y-%m-%d-%H%M).md"   # git-ignored
```

```markdown
# Auto mode, started 2026-11-19 10:30 UTC

## Summary

- Batch 1 (#42, #37, #39): PR !50 (link), CI green, not merged: 1 point to review (#42).
- #31 Title: parked on a blocking point.
- Skipped when picking: #33 (a decision), #35 (needs the Marketplace publisher).
- Stopped: no issue left that passes the tests. Answer #31's point, then `/auto`.

## Open points

### #42 Title

- **To review.** The question, what was done and why, the other options. Where: PR !50.

### #31 Title

- **Blocking.** The question, the options, a recommendation, what is done. Where: branch `31/...`, worktree `<path>`.
```

- **Summary:** a line per batch (its issues, pull request, CI, merged and released or waiting) and per issue outside
  one (parked, failed), the skipped ones with their reason, and at the end why the loop stopped and how to resume.
  Kept current.
- **Open points:** a subsection per issue (`### #N Title`), only ever appended to. A point is **Blocking** (the issue
  is parked until the owner answers under it or in the session) or **To review** (work went on with the
  recommendation). A `FAILED` result is always a point.

Write it after every result and before stopping.

## The loop

Before the first cycle: `git fetch origin`; a dirty working tree stops it. Before each cycle (picking, or carrying on
after an answer), check the usage (below).

### 1. Housekeeping

1. **A batch from an earlier session** (`batch=` in the flag, not shipped): carry on filling it.
2. **Refresh:** each open pull request of mine that is `CONFLICTING` or failing, and a batch pull request the `merge`
   skill found behind `<base>`, goes to a worker to run the `pr` skill on its branch (which runs the local gate before
   pushing). A conflict it cannot resolve is a **Blocking** point.
3. **Merge:** each batch pull request of this run that is green and leaves nothing to review (step 5), oldest first.
4. **Carry on** each **Blocking** point the owner has answered, one at a time (step 4).

With an issue named, only that issue's pull request is looked at.

### 2. Pick

```bash
gh issue list --state open --limit 200 --json number,title,body,labels,blockedBy
gh project item-list <board> --owner <board-owner> --format json --limit 500   # this repo's items only
```

The first by Priority (then lowest number) that:

- has a Priority;
- is not in the batch, and has no open pull request (`gh pr list --state open --search "<number>"`);
- is not blocked (`blockedBy`) or parked;
- is work, not a choice: not a title starting Decide, Explore, Brainstorm, Design or Rethink, nor a body asking for
  options first;
- can be done in the repo: not the Marketplace publisher, a third party's account or permission, a publish by hand, a
  measurement against the real Claude endpoint beyond `npm run smoke`, or a legal opinion;
- has not failed in this run.

Nothing passes: ship the batch if it holds anything (step 5), then stop.

**An issue named** is the pick, untested against the list (the owner chose it), and a batch of its own. Stop instead
if it does not exist, is closed or a pull request, already has an open pull request, or is blocked (say by what).
Never pick another in its place.

### 3. Work

One issue at a time, in the background, with an `Agent` (general-purpose) given the issue's number, title and body,
"Auto mode is ON", and the brief below. The first issue of a batch: `isolation: "worktree"`, and the worker makes the
branch; then record `batch=` and `worktree=` from its reply. Later issues: no `isolation`, and the brief opens with
"Work in the worktree `<path>`, on `<batch branch>`".

1. Read the issue, CLAUDE.md, CONTRIBUTING.md and the docs it points at. Already done, not what its title says, or
   outside the repo (step 2's list): answer `SKIPPED`.
2. First of a batch: `git fetch origin <base> && git checkout -b batch/auto-<YYYYMMDD-HHMM> --no-track
   origin/<base>`. Then `npm ci` if `node_modules` is missing. Note `HEAD`: the batch as it was.
3. Do the work, keeping to the issue; for a bug, the failing test first. When something is the owner's call:
   - **Can wait:** a choice the issue leaves open, wording, a design detail, what the status bar or tooltip shows.
     Go on with your recommendation and keep the point for the reply. A batch with a point is not merged, so the
     owner sees it first.
   - **Cannot go on:** a CLAUDE.md rule the issue seems to break, a new host contacted or anything new kept about the
     login that the issue does not settle, a destructive step, something only the owner can do, or options so far
     apart that one would waste the work. Answer `NEEDS_DECISION`.
4. `npm run typecheck` and `npm run test:coverage`; the integration and UI tests (`pr` skill, step 4) when `src/` or
   `test/` changed; `/security-audit` with CONTRIBUTING.md's "Security review" checklists when the paths it names
   changed.
5. Passing: the `commit` skill, every subject ending `(#<issue>)`. Not passing, or `NEEDS_DECISION`: commit nothing on
   the batch branch. Move the work to `<issue>/<short-kebab-description>` (`git stash -u`, `git checkout -b <it>
   --no-track`, `git stash pop`, commit it there, no push), then `git checkout <batch branch>`, clean, at the `HEAD`
   noted in step 2.
6. Reply: a first line, a few lines of detail, then `Open points:` one per line (or `none`). The first line is one of:
   - `DONE <batch branch> <worktree>`
   - `NEEDS_DECISION`: the question, options, recommendation, what is done, and the branch it is on.
   - `FAILED`: what was tried and the last error (a test it cannot pass, a permission or auth refusal, a `commit`
     skill anomaly), and the branch it is on.
   - `SKIPPED`: why.

### 4. After the result

Append the worker's points to the issue's subsection as **To review**, and update the Summary.

- **`DONE`:** add the issue to `batched=`. At the `cap=`, or a named issue: ship it (step 5). Else pick again.
- **`SKIPPED`:** pick again. A named issue: delete the flag and stop.
- **`FAILED`:** never picked again in this run. Two in a row: ship the batch, then stop. A named issue: stop, keeping
  the flag.
- **`NEEDS_DECISION`:** a **Blocking** point; the issue is parked on its own branch, and the loop goes on. A named
  issue: stop, keeping the flag.

**Carrying on**, once answered: write the answer under the point, then a worker in the current batch (as step 3) with
the brief, the answer, and "Bring the work of `<issue branch>` onto the batch first: `git cherry-pick --no-commit
<its commit>`". It enters the batch like any other issue.

### 5. Ship

A worker in the batch's worktree, with "Auto mode is ON":

1. The `pr` skill: rebase, changelog (one entry for the whole batch), the local gate, push, and the pull request with
   a `Resolves` line per issue.
2. `gh pr checks <pr> --watch`. On a failure: the `ci` skill on every failing job, then the `commit` skill (its push is
   gated), and watch again; three rounds at most.
3. Reply `PR <url> green`, or `FAILED` with the last error.

`FAILED`: a point under each issue of the batch, and stop. Green: the batch **leaves nothing to review** when none of
its issues has a **To review** point. Then the `merge` skill, here in the loop's session:

| Merge result | Then |
|---|---|
| Merged: released, or nothing to release | Go on |
| Behind `<base>` | Refresh it (step 1); step 1 merges it when green again |
| Refused (a check, a conflict, GitHub, a permission) | A **To review** point; the pull request waits for the owner |
| **Release failed** | A **Blocking** point with the failing step, and **stop** |

With a point to review it waits for the owner, and the Summary says so. Either way, clear `batch=`, `worktree=` and
`batched=`: the next pick starts a new batch from `origin/<base>`. A named issue: delete the flag and stop.

### 6. Stop

When: nothing passes step 2 and no answered point is left; the named issue ended; a release failed; two failures in a
row; the owner types something; `gh` or `git` auth fails; or a usage limit is reached. A Blocking point alone never
stops the loop.

Ship the batch first, if it holds anything, except when the owner typed, auth failed or a usage limit was reached:
then it stays in the flag, and `/auto` ships it. Keep the flag unless the owner turned it off or a named issue ended
merged, waiting for review, or skipped. Update the Summary (why it stopped, how to resume: `/auto`, or `/auto on [N]`
without a flag), then end with the report's full path, the pull requests (link, CI, merged or waiting), what is
blocking on what, and how many points wait for review.

### Reading the usage

This repo's own extension (0.7.0 or later, `claudeLimitsMeter.commandLine` on) answers from the shell, reading only
its own last reading:

```bash
CL="${XDG_STATE_HOME:-$HOME/.local/state}/claude-limits-meter/claude-limits.cjs"   # macOS: ~/Library/Application Support/claude-limits-meter/
test -f "$CL" && node "$CL" --fresh 120 --max-5h 90 --max-7d 95
```

- `0`: room; go on.
- `1`: the 5-hour limit is at 90% or the weekly at 95%; stop, with the line it printed in the report.
- `2`, or no command: it cannot tell (`--fresh` refuses a reading over 120 s old; VS Code does not check while
  unfocused, and answers the request only from a window that may check). Try the session's next way of reading usage;
  failing that, go on and note in the Summary from which cycle usage was unread. It never stops or asks for that alone.

The loop runs only while a session runs it; the flag outlasts the session, but nothing continues alone.
