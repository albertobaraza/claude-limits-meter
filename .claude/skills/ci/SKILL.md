---
name: ci
description: "Check the CI status for the current branch, and fix any failure locally: pull the actual error from the failing job, reproduce it locally, edit the code, and verify the fix. USE FOR: check CI, CI status, did CI pass, check the pipeline, check build status, why did CI fail, fix CI. DO NOT USE FOR: creating a PR (see the pr skill), committing or pushing the fix (see the commit skill)."
allowed-tools: Bash(git status) Bash(git diff *) Bash(git log *) Bash(git branch *) Bash(git rev-parse *) Bash(git fetch *) Bash(git show *) Bash(git -C ../ci show *) Bash(gh pr view *) Bash(gh pr checks *) Bash(gh run list *) Bash(gh run view *) Bash(gh run watch *) Bash(gh api repos/albertorga/ci/contents/*) Bash(gh auth status) Bash(npm run *) Bash(npm test) Bash(npm test *) Bash(./scripts/run.sh check) Bash(./scripts/run.sh npm *) Bash(shellcheck *) Bash(docker build *) Read Edit Grep Glob
---

Report this branch's CI and fix what fails, locally. It ends at a verified local fix: committing is the `commit`
skill's. Each push to the pull request runs CI again, so fix every failure before handing over, and run the local gate
(`.claude/repo.md`, "Local gate") on the result.

Read the workflows (`.github/workflows/*.yml`) rather than assuming jobs: `on:` decides when each runs (a
`pull_request` one has nothing until a pull request exists), and a path filter or `if:` can skip a job, which is not
a failure. A step `uses: albertorga/ci/actions/<action>@<ref>` is a shared action: read its `action.yml` at that
`<ref>` (`git -C ../ci show <ref>:actions/<action>/action.yml`, or `gh api
"repos/albertorga/ci/contents/actions/<action>/action.yml?ref=<ref>" --jq .content | base64 -d`), never at `main`.

## 1. Status

- A pull request (`gh pr view --json number,url`): `gh pr checks --json name,state,bucket,link,workflow`.
- None: `gh run list --branch <branch> --limit 10 --json databaseId,workflowName,status,conclusion`. No runs and the
  workflows are `pull_request`-only: say CI has not run and offer the `pr` skill.

Still running: say so and stop; never poll in a loop (`gh pr checks --watch` is there if the user wants to wait).

## 2. The error

`gh run view <run-id> --log-failed`: the failing step and assertion, not "job X failed".

## 3. Reproduce, fix, verify

The failing step's `run:` (or the shared action's script) is the local repro, run the way "Local gate" runs things here
(in a container, where the repo does): run it before editing, edit, then run it again until it passes, the job's whole
command and not only the narrowest repro. Except:

- A container-only check (an image scan): reproduce its intent with the repo's own tooling (`scripts/`, `docker
  build`).
- A job on another system: reproduce what it checks on this one, and say that only CI confirms the fix.
- The changelog or version check: the fix is the `changelog` skill, never a hand edit.
- A secret-scan finding: report the file and line; the owner decides whether it is real (to rotate) or false.
- Release or registry state, or secrets only CI has: no local repro; report the error.

## 4. Report

Each job: pass, fail, pending or skipped. For a fix, what changed and that the local command passes. For anything not
fixed, the exact error (test name, type error, CVE id).

`gh auth status` failing: say so and stop.
