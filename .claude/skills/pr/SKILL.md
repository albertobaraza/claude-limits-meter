---
name: pr
description: "Create a GitHub pull request for the current branch, or refresh one that's already open. Rebases the branch onto the base if it is behind, runs the changelog skill when CI's changelog check would fail, runs the local gate (CI's checks, locally) so the pull request's CI run is expected to pass, then pushes and drafts a title and a Summary/Test plan body from every commit ahead of the base, with a Resolves line for each issue the branch's commits name. Stops only for an anomaly (see the commit skill). USE FOR: create PR, open a PR, make a pull request, submit a PR, refresh a PR's description, run the local gate. DO NOT USE FOR: reviewing an existing PR (see the code-review skill), merging (see the merge skill), or checking CI status (see the ci skill)."
allowed-tools: Bash(git status) Bash(git diff *) Bash(git log *) Bash(git branch *) Bash(git rev-parse *) Bash(git rev-list *) Bash(git fetch *) Bash(git rebase origin/*) Bash(git rebase --abort) Bash(git push) Bash(git push -u origin *) Bash(git push --force-with-lease) Bash(gh pr list *) Bash(gh pr view *) Bash(gh pr checks *) Bash(gh pr create *) Bash(gh pr edit *) Bash(gh issue view *) Bash(gh auth status) Bash(node scripts/*) Bash(grep *) Bash(npm audit *) Bash(npm run *) Bash(npm test) Bash(xvfb-run *) Bash(pre-commit *) Bash(docker *) Read Grep Glob Skill(changelog)
---

Open, or refresh, the pull request of the current branch against `<base>` (`main`). The `commit` skill's git limits
and anomalies apply.

CI runs on every pull request event (opening it, and each push to it): unit tests on three systems, the integration
test in four VS Code setups, the UI test, about a quarter of an hour. So a branch bundles a batch of work (CLAUDE.md,
"Conventions"), and it reaches a pull request only once the local gate passes.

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
  kept, or this branch's release renumbered above the base's top version in `CHANGELOG.md`, `package.json` and
  `package-lock.json`, keeping both entries. Anything else: `git rebase --abort` and stop, naming the files.

## 3. Changelog, when CI would ask for it

`ci.yml`'s `changelog` job runs `scripts/release-metadata.js`: it fails a pull request when `package.json`'s version
differs from `CHANGELOG.md`'s top entry, or when `src/` or `package.json` changed and the version is one a release has
already used. Check against `origin/<base>`:

```bash
node scripts/release-metadata.js check-changelog
node scripts/release-metadata.js check-unreleased origin/<base>
last=$(git log -1 --format=%H origin/<base>..HEAD -- CHANGELOG.md)   # an entry older than the last change
git diff --name-only "$last"..HEAD -- src package.json               # to src/ or package.json is stale too
```

Needed (a check fails, or the entry is stale): run the `changelog` skill with `<base>` read as `origin/<base>`, and
leave its push to step 5; then check again. If it stopped or a check still fails: anomaly. Never hand-edit
`CHANGELOG.md` or the version. Not needed: say so in one line.

## 4. Local gate

The one definition of it: CI's checks, run here on the commit about to be pushed. A gate that already passed at this
same `HEAD` need not run again.

```bash
npm audit --audit-level=high
npm run typecheck && npm run test:coverage && npm run test:package
node scripts/check-commit-message.js --range origin/<base>..HEAD
pre-commit run --all-files
docker run --rm -v "$PWD:/repo" <ci.yml's gitleaks image, tag and digest> git /repo --redact --no-banner
```

When the branch changes `src/`, `test/`, `package.json`, `package-lock.json` or `.vscodeignore` (`git diff --name-only
origin/<base>...HEAD`), the real VS Code too (on macOS or Windows without `xvfb-run`; `npm run test:integration:docker`
does the first and last in a clean container):

```bash
xvfb-run -a npm run test:integration
VSCODE_VERSION=1.125.0 xvfb-run -a npm run test:integration
xvfb-run -a -s "-screen 0 1280x800x24" npm run test:ui
```

When it changes `.github/workflows/`: `actionlint`, at the version `ci.yml` installs (its release binary, or
`docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:<version> -color`).

A failure: fix it (a new commit), and run the gate again. Never push past a red gate. What has no local run (the unit
tests on macOS and Windows, the integration test on them) goes in the test plan as checked by CI alone.

## 5. Push

As the `commit` skill does; after a rebase that rewrote pushed commits, `git push --force-with-lease`.

## 6. Linked issues

Every `<N>` from the branch name (`<N>/...`) and from commit subjects ending `(#<N>)`: `gh issue view <N> --json
number,state`. Each that is an open issue gets a `Resolves #<N>` line; any other number is left out, never guessed.

## 7. Draft

- **Title:** under 70 characters, the branch's overall change.
- **Body:**

  ```markdown
  Resolves #<N>
  Resolves #<M>

  ## Summary
  - <one bullet per distinct change, net of fixes to this branch's own earlier commits>

  ## Test plan
  - [ ] <only what needs a human; nothing CI already runs>
  ```

No commit hashes, no "this PR", no AI attribution or "Generated with" footer.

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
