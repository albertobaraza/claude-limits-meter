---
name: commit
description: Stage and commit all changes using the project's commit style, then push the feature branch; stops only for an anomaly (see Anomalies). Trigger when the user says "commit", "make a commit", "commit the changes", "save the changes", "git commit", "commit and push", or any similar phrasing asking to record current work into git history.
allowed-tools: Bash(git status) Bash(git diff) Bash(git branch *) Bash(git checkout *) Bash(git add *) Bash(git commit *) Bash(git push *) Bash(git rev-parse *) Bash(git log *) Bash(git fetch *) Bash(gh pr list *) AskUserQuestion
---

Commit all changes in focused commits and push the feature branch. `.claude/repo.md` holds what is this repo's own
(`<base>`, "Commits"): read it first.

This file is the one source of two things the other skills refer to: the **git limits** and the **anomalies**.

## Git limits

Never push to `<base>` or from a branch that tracks it, never force-push (bar the `pr` skill's `--force-with-lease`
right after its rebase), never skip hooks (`--no-verify`), never amend a pushed commit, never add a `Co-Authored-By`
line. Merging is the `merge` skill's alone; releasing, publishing and deploying by hand are never this skill's.

## 1. Read the change

`git status` and `git diff`.

## 2. Be on a feature branch

A branch is a batch, not a task (CLAUDE.md, "Conventions"): on a feature branch whose pull request is not merged yet,
new work goes on it, another task included. A branch of its own, from `<base>`, only for work that must ship apart
from the batch (an urgent fix), or when the branch's pull request is already merged or closed.

On `<base>`:

1. The issue number: from the conversation, else ask with `AskUserQuestion` (offer `NO-ISSUE`; a number comes
   through "Other"). In auto mode, never ask: the brief names the branch.
2. `git checkout -b <issue-or-NO-ISSUE>/<short-kebab-description> --no-track`. `--no-track` keeps it from tracking
   `<base>`'s upstream, which would send a plain `git push` to `<base>`.
3. `git branch --show-current` must now print the new branch. If it still says `<base>`, stop.

## 3. Plan the commits

Split by concern (two unrelated fixes, a feature and a chore, code and its docs): 2–4 commits is usual, one only
when the change is inseparable. Each message is one line, `<type>: <what>`, with `type` one of `feat`, `fix`,
`chore`, `docs`, `refactor`, `style`, `test`, and ending ` (#<N>)` when it is work for issue N: that is how the `pr`
skill finds every issue a batch resolves. Print the plan as a numbered list with the files of each, then go on.

## 4. Commit

Check once more that the branch is not `<base>`. For each commit: `git add <its files>`, then

```bash
git commit -m "$(cat <<'EOF'
<message>
EOF
)"
```

## 5. Push

Check the upstream does not track `<base>` (`git rev-parse --abbrev-ref --symbolic-full-name @{u}`; none is fine).
Then `gh pr list --head <branch> --state open --json number`:

- **No open pull request:** push (`git push -u origin <branch>` the first time, `git push` after). It runs no CI.
- **An open one:** each push runs CI again. Push only once the `pr` skill's local gate has passed at this `HEAD`;
  until then the commits stay local, and say so. Several fixes go up in one push.

The pre-push hooks run here, when they are installed (`git rev-parse --git-path hooks/pre-push` names a file that is
there). When they are not, run what "Commits" says they run by hand before pushing, and say that they are missing.
Report what was pushed, or kept local, in one line.

## Anomalies

Stop and tell the owner, without working around it:

- **Before committing:** on `<base>` with no issue number; detached HEAD; a merge, rebase or cherry-pick in progress;
  something that looks like a secret (a key, a token, `.env`), what "Commits" says is never committed, or a large or
  binary file nobody asked for; changes that belong to work that must ship apart.
- **A hook fails:** fix it when the cause is plainly this change, in a new commit, at most twice; otherwise stop with
  the output.
- **The push fails** (non-fast-forward, behind or diverged, no `origin`, auth, the pull request already merged or
  closed). Never answer with a force, a pull or a rebase.
- **The tree is not clean after committing** for a reason you cannot explain.
