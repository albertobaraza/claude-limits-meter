---
name: changelog
description: "Prepare a new changelog release entry on a feature branch. Reads commits since main, infers the version bump (major/minor/patch), updates CHANGELOG.md and the version in package.json (and package-lock.json), then commits and pushes. USE FOR: release, changelog, version bump, bump version, new release, prepare release. DO NOT USE FOR: creating feature branches, running tests, merging (see the merge skill) or publishing."
allowed-tools: Bash(git *) Bash(npm version *) Bash(node scripts/release-metadata.js *) Bash(grep *) Bash(date *) Read Edit
---

Write one release entry in `CHANGELOG.md`. `<base>` is `main` (the `pr` skill passes `origin/main`). The `commit`
skill's git limits and anomalies apply.

`CHANGELOG.md` is shown on the Marketplace page and becomes the GitHub release's notes: it is written for the people
who use the extension, not for whoever works on the repo.

## 1. Preconditions

On `<base>`: stop. `git log <base>..HEAD --oneline` empty: stop, nothing to release.

## 2. The net change

From `git log <base>..HEAD --pretty=format:"%s%n%b"` and the diff, keep only what changes `<base>`. Leave out:

- a fix to something this branch itself introduced, and the mistake it fixes;
- anything added and reverted within the branch;
- this skill's own earlier `chore: bump version ...` commits;
- changelog, version and docs-only commits, and what a user never meets (tests, CI, `scripts/`, `.claude/`).

## 3. The version

The bump, from the net change (SemVer 2.0.0; when in doubt, patch):

| Net change | Bump |
|---|---|
| Breaking change: a setting or command removed or renamed, a raised minimum VS Code | major |
| New feature, command or setting | minor |
| Fix, a change to how something looks or reads, docs, refactor, dependency update | patch |

Apply it to **`<base>`'s** version (`git show <base>:package.json | grep -m1 '"version"'`), never the working tree's.

Whether this skill already ran on the branch: if the top `## [` entry of `CHANGELOG.md` is not in `<base>`'s, it did,
and that entry is **replaced in place**, sized on all the net change. Never stack a second, and never edit an entry
that `<base>` already has: that release has shipped.

## 4. CHANGELOG.md

Keep a Changelog 1.1.0, in the file's existing style. Insert after the preamble (or replace, per step 3):

```markdown
## [X.Y.Z] - YYYY-MM-DD

### Added

- ...
```

Only sections with bullets (`Added`, `Changed`, `Fixed`, `Removed`). Each bullet says the effect as a user meets it,
in the extension's own names (the commands, settings and menu entries as `package.json` and `view.ts` show them), not
the mechanics; every net change that affects behaviour belongs, internal fixes included. Read the first entries for
the voice.

## 5. Version, commit, push

```bash
npm version X.Y.Z --no-git-tag-version --allow-same-version   # package.json and package-lock.json together
node scripts/release-metadata.js check-changelog
git add CHANGELOG.md package.json package-lock.json
git commit -m "chore: bump version to X.Y.Z and update CHANGELOG"
```

A re-run makes a new commit that supersedes the old one; never amend. Push as the `commit` skill does; run from the
`pr` skill, leave the push to it.

Report the entry that was written.
