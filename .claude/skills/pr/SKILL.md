---
name: pr
description: "Create a GitHub pull request for the current branch, or refresh one that's already open. Rebases the branch onto the base if it is behind, runs the changelog skill when CI's changelog check would fail, runs the local gate (CI's checks, locally) so the pull request's CI run is expected to pass, then pushes and drafts a title and a Summary/Test plan body from every commit ahead of the base, with a Resolves line for each issue the branch's commits name. Stops only for an anomaly (see the commit skill). USE FOR: create PR, open a PR, make a pull request, submit a PR, refresh a PR's description, run the local gate. DO NOT USE FOR: reviewing an existing PR (see the code-review skill), merging (see the merge skill), or checking CI status (see the ci skill)."
allowed-tools: Bash(git status) Bash(git diff *) Bash(git log *) Bash(git branch *) Bash(git rev-parse *) Bash(git rev-list *) Bash(git fetch *) Bash(git rebase origin/*) Bash(git rebase --abort) Bash(git push) Bash(git push -u origin *) Bash(git push --force-with-lease) Bash(gh pr list *) Bash(gh pr view *) Bash(gh pr checks *) Bash(gh pr create *) Bash(gh pr edit *) Bash(gh issue view *) Bash(gh auth status) Bash(git show *) Bash(grep *) Bash(npm audit *) Bash(npm run *) Bash(npm test) Bash(./scripts/run.sh check) Bash(./scripts/run.sh npm *) Bash(docker build *) Read Grep Glob Skill(changelog)
---

Open, or refresh, the pull request of the current branch against `<base>`. `.claude/repo.md` holds what is this repo's
own (`<base>`, "Changelog", "Local gate"): read it first. The `commit` skill's git limits and anomalies apply.

CI runs on every pull request event (opening it, and each push to it) and spends paid Actions minutes. So a branch
bundles a batch of work (CLAUDE.md, "Conventions"), and it reaches a pull request only once the local gate passes.

## 1. Preconditions

- On `<base>`: stop, a pull request needs a feature branch.
- `gh pr list --head <branch> --state open --json number,url`: an open one is refreshed (its body redrafted in step
  7), never duplicated.
- `git log <base>..HEAD --pretty=format:"%s%n%b"` and `git diff <base>...HEAD --stat`: empty means nothing to open;
  stop. Read every commit, not only the last.

## 2. Rebase

```bash
git fetch origin
git rev-list --count HEAD..@{u}            # the remote has commits this branch lacks
git rev-list --count HEAD..origin/<base>   # the base moved on
```

- The remote has commits this branch lacks: anomaly.
- The base moved on: `git rebase origin/<base>`. Resolve a conflict only when it is mechanical: both sides' additions
  kept, or this branch's release renumbered above the base's top version in every file "Changelog" names, keeping both
  entries. Anything else: `git rebase --abort` and stop, naming the files.

## 3. Changelog, when CI would ask for it

"Changelog" says what asks for a release entry: a workflow's job, whose watched paths are read from the workflow and
never from memory, or the paths that owe one (neither: skip this step). Check against `origin/<base>`:

```bash
grep -m1 '^## \[' CHANGELOG.md                                       # must be the version the version file has
git diff --name-only origin/<base>...HEAD -- <watched-paths>
git diff origin/<base>...HEAD -- CHANGELOG.md | grep -E '^\+## \['
last=$(git log -1 --format=%H origin/<base>..HEAD -- CHANGELOG.md)   # an entry older than the last watched change
git diff --name-only "$last"..HEAD -- <watched-paths>                # is stale too
```

Needed (a check would fail, or the entry is stale): run the `changelog` skill with `<base>` read as `origin/<base>`,
and leave its push to step 5; then check again. If it stopped or the check still fails: anomaly. Never hand-edit
`CHANGELOG.md` or the version. Not needed: say so in one line.

## 4. Local gate

CI's checks, run here on the commit about to be pushed: the commands under "Local gate", the conditional ones when the
branch changed what they name. That list is the one definition of the gate; when a workflow has a check it lacks, add
it there in this branch. A gate that already passed at this same `HEAD` need not run again.

A failure: fix it (a new commit), and run the gate again. Never push past a red gate. What has no local run goes in the
test plan as checked by CI alone, and so does a check this machine cannot run (say which, and why).

## 5. Push

As the `commit` skill does; after a rebase that rewrote pushed commits, `git push --force-with-lease`.

## 6. Linked issues

Every `<N>` from the branch name (`<N>/...`) and from commit subjects ending `(#<N>)`: `gh issue view <N> --json
number,state`. Each that is an open issue gets a `Resolves #<N>` line; any other number is left out, never guessed.

## 7. Draft

- **Title:** under 70 characters, the branch's overall change.
- **Body**, the shape of `.github/pull_request_template.md`:

  ```markdown
  Resolves #<N>
  Resolves #<M>

  ## Summary
  - <one bullet per distinct change, net of fixes to this branch's own earlier commits>

  ## Test plan
  - [ ] <only what needs a human; nothing CI already runs>
  ```

No commit hashes, no "this PR", no AI attribution or "Generated with" footer. Nothing that "Names" keeps out of an
issue.

## 8. Create or update

```bash
gh pr create --base <base> --head <branch> --title "<title>" --body "$(cat <<'EOF'
<body>
EOF
)" --assignee "@me"
gh pr edit <branch> --body "..."   # an open one: the body only
```

Report the URL.

## Anomalies

The `commit` skill's, plus: the remote branch ahead, a conflict that is not mechanical, the `changelog` skill failing
(step 3), a gate that stays red after fixing what is plainly this branch's, and `gh auth status` failing.
