---
name: ci
description: "Check the CI status for the current branch, and fix any failure locally: pull the actual error from the failing job, reproduce it locally, edit the code, and verify the fix. USE FOR: check CI, CI status, did CI pass, check the pipeline, check build status, why did CI fail, fix CI. DO NOT USE FOR: creating a PR (see the pr skill), committing or pushing the fix (see the commit skill)."
allowed-tools: Bash(git status) Bash(git diff *) Bash(git log *) Bash(git branch *) Bash(git rev-parse *) Bash(git fetch *) Bash(git show *) Bash(gh pr view *) Bash(gh pr checks *) Bash(gh run list *) Bash(gh run view *) Bash(gh run watch *) Bash(gh auth status) Bash(npm run *) Bash(npm test) Bash(xvfb-run *) Bash(node scripts/*) Bash(pre-commit *) Bash(docker *) Read Edit Grep Glob
---

Report this branch's CI and fix what fails, locally. It ends at a verified local fix: committing is the `commit`
skill's. Each push to the pull request runs CI again, so fix every failure before handing over, and run the `pr`
skill's local gate on the result.

Read the workflows (`.github/workflows/*.yml`) rather than assuming jobs: `on:` decides when each runs (a
`pull_request` one has nothing until a pull request exists), and a path filter or `if:` can skip a job, which is not
a failure.

## 1. Status

- A pull request (`gh pr view --json number,url`): `gh pr checks --json name,state,bucket,link,workflow`.
- None: `gh run list --branch <branch> --limit 10 --json databaseId,workflowName,status,conclusion`. No runs and the
  workflows are `pull_request`-only: say CI has not run and offer the `pr` skill.

Still running: say so and stop; never poll in a loop (`gh pr checks --watch` is there if the user wants to wait).

## 2. The error

`gh run view <run-id> --log-failed`: the failing step and assertion, not "job X failed". The UI job keeps its
screenshots as an artifact (`gh run download <run-id>`): look at them for a UI failure.

## 3. Reproduce, fix, verify

The failing step's `run:` is the local repro: run it before editing, edit, then run it again until it passes, the
job's whole command and not only the narrowest repro. Except:

- A job on macOS or Windows only: reproduce what it checks on this system (paths through `path`, no file modes, line
  endings), and say the fix is confirmed only by CI.
- The integration or UI test: `xvfb-run -a npm run test:integration` (`VSCODE_VERSION=1.125.0` for the oldest), `xvfb-run
  -a -s "-screen 0 1280x800x24" npm run test:ui`, or both in a clean container with `npm run test:integration:docker`.
- The changelog or version check: the fix is the `changelog` skill, never a hand edit.
- A secret-scan finding: report the file and line; the owner decides whether it is real (to rotate) or false.
- Release or Marketplace state, or secrets only CI has: no local repro; report the error (the `release` skill reads
  that state).

## 4. Report

Each job: pass, fail, pending or skipped. For a fix, what changed and that the local command passes. For anything not
fixed, the exact error (test name, type error, CVE id).

`gh auth status` failing: say so and stop.
