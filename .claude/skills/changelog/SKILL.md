---
name: changelog
description: "Prepare a new changelog release entry on a feature branch. Reads commits since the base branch, infers the version bump (major/minor/patch), updates CHANGELOG.md, the version file and, where the repo keeps them, the release notes its users read, then commits and pushes. USE FOR: release, changelog, version bump, bump version, new release, prepare release. DO NOT USE FOR: creating feature branches, running tests, merging (see the merge skill), publishing or deploying."
allowed-tools: Bash(git status) Bash(git diff *) Bash(git log *) Bash(git show *) Bash(git branch *) Bash(git rev-parse *) Bash(git add *) Bash(git commit *) Bash(git push) Bash(git push -u origin *) Bash(npm version *) Bash(./scripts/run.sh npm version *) Bash(grep *) Bash(date *) Read Edit
---

Write one release entry. `.claude/repo.md`, "Changelog", holds what is this repo's own: where the version is, how it is
read and set, who reads the entry, and the public notes, if any. Read it first. `<base>` is there too (the `pr` skill
passes `origin/<base>`). The `commit` skill's git limits and anomalies apply.

## 1. Preconditions

On `<base>`: stop. `git log <base>..HEAD --oneline` empty: stop, nothing to release. The repo has no releases: say so
and stop.

## 2. The net change

From `git log <base>..HEAD --pretty=format:"%s%n%b"` and the diff, keep only what changes `<base>`. Leave out:

- a fix to something this branch itself introduced, and the mistake it fixes;
- anything added and reverted within the branch;
- this skill's own earlier `chore: bump version ...` commits;
- changelog, version and docs-only commits.

## 3. The version

The bump, from the net change (SemVer 2.0.0; when in doubt, patch), read as "Bumps" says, where "Changelog" has one:

| Net change | Bump |
|---|---|
| Breaking change, removed or changed public interface | major |
| New feature, command, pipeline or entity | minor |
| Fix, docs, refactor, dependency update | patch |

Apply it to **`<base>`'s** version, never the working tree's.

Whether this skill already ran on the branch: if the top `## [` entry of `CHANGELOG.md` is not in `<base>`'s, it did,
and that entry (and its public notes) is **replaced in place**, sized on all the net change. Never stack a second, and
never edit an entry `<base>` already has: that release has shipped.

## 4. CHANGELOG.md

Keep a Changelog 1.1.0, in the file's existing style: read its first entries for the voice. Insert after the preamble
(or replace, per step 3), with today's date from `date +%Y-%m-%d`:

```markdown
## [X.Y.Z] - YYYY-MM-DD

### Added

- ...
```

Only sections with bullets (`Added`, `Changed`, `Fixed`, `Removed`). Each bullet says the effect, not the mechanics;
every net change that affects behaviour belongs, internal fixes included.

## 5. The public notes

"Public notes: none": skip this step. Otherwise the same release is told a second time, to the people who use the
product, in the files and by the rules named there: same version and date as step 4, at the top of each file (or
replacing this branch's, per step 3). Read the first entries of each for the voice.

- **Only what they see or do differently.** Not CI, deploys, scripts, docs, tests, refactors, formats or internal
  names. Nothing visible: no entry, and say so; never fill the gap.
- What it is and why it matters to the reader, benefit first, present tense, reworded from the bullet and not copied;
  several bullets of one idea are one item. A fact the reader needs (what is kept about them, a limit, what to do) is
  never dropped to shorten it.
- No jargon: the names the product itself uses today. Each language written for its own readers, not translated word
  by word.

## 6. Version, commit, push

Set the version as "Changelog" says, then stage only what this skill changed:

```bash
git add CHANGELOG.md <the version files, and the public notes step 5 wrote>
git commit -m "chore: bump version to X.Y.Z and update CHANGELOG"
```

A re-run makes a new commit that supersedes the old one; never amend. Push as the `commit` skill does; run from the
`pr` skill, leave the push to it.

Report the entry, and the public notes (or that nothing was visible to a user).
