# This repo, for the skills

The generic skills (`commit`, `changelog`, `pr`, `ci`, `merge`, `todo`, `auto`) are the same file in every repo, copied from
[albertorga/claude](https://github.com/albertorga/claude): change them there, never here. What is this repo's own is below.

## Names

- `<base>` is `main`.
- `<board>` is `6`, `<board-owner>` is `albertorga`: the **Claude** board (https://github.com/orgs/albertorga/projects/6),
  shared with other repos.
- Issue types: labels (`bug`, `enhancement`): GitHub has types only in an organization, and this repo is a person's.
- The repo is public, and anyone can open an issue.

## Commits

- Never committed: a token, a `.credentials.json`, a `.vsix` or other build output.
- Publishing (`vsce publish`, `npm publish`) is never Claude's.
- The pre-push hooks run: `no-push-to-main`, the typecheck and the unit tests.

## Changelog

- Version: `package.json` (and its lock). `<base>`'s is `git show <base>:package.json | grep -m1 '"version"'`; set it with
  `npm version X.Y.Z --no-git-tag-version --allow-same-version`; stage `package.json package-lock.json`. Then
  `node scripts/release-metadata.js check-changelog`.
- Asked for by: `ci.yml`'s `changelog`, which runs `node scripts/release-metadata.js check-changelog` and `check-unreleased
  origin/<base>`. The paths it watches are `src` and `package.json`.
- Read by: the people who use the extension: it is shown on the Marketplace page and becomes the release's notes. Each
  bullet says the effect as a user meets it, in the extension's own names (the commands, settings and menu entries as
  `package.json` and `view.ts` show them). What a user never meets (tests, CI, `scripts/`, `.claude/`) stays out.
- Bumps: major, a setting or command removed or renamed, a raised minimum VS Code; minor, a new feature, command or
  setting; patch, a fix, a change to how something looks or reads, the rest.
- Public notes: none beside it.

## Local gate

```bash
npm audit --audit-level=high
npm run typecheck && npm run test:coverage && npm run test:package
node scripts/check-commit-message.js --range origin/<base>..HEAD
pre-commit run --all-files
docker run --rm -v "$PWD:/repo" <ci.yml's gitleaks image, tag and digest> git /repo --redact --no-banner
```

When the branch changes `src/`, `test/`, `package.json`, `package-lock.json` or `.vscodeignore`, the real VS Code too (on
macOS or Windows without `xvfb-run`; `npm run test:integration:docker` does the first and last in a clean container):

```bash
xvfb-run -a npm run test:integration
VSCODE_VERSION=1.125.0 xvfb-run -a npm run test:integration
xvfb-run -a -s "-screen 0 1280x800x24" npm run test:ui
```

When it changes `.github/workflows/`: `actionlint`, at the version `ci.yml` installs.
CI alone: the unit tests and the integration test on macOS and Windows. The UI job keeps its screenshots as an artifact
(`gh run download <run-id>`): look at them for a UI failure.

## After a merge

A merge that changes the version releases it, and while the `PUBLISH_TO_MARKETPLACE` variable is `true`, publishes it to
every user (docs/RELEASING.md).

- `release.yaml`, on every push to `<base>`. Fails: nothing is retried; the `release` skill says what is missing. Passes with
  no new release: the version already had one, since nothing in `src/` or `package.json` changed. Passes with one:
  `gh release view vX.Y.Z --json assets` holds the `.vsix`, and with publishing on (`gh variable list`),
  `npx vsce show <publisher>.<name> --json` names the version, after a few minutes.

## Auto mode

- Never, whatever the issue says: publish or tag by hand, change the repository's variables (`PUBLISH_TO_MARKETPLACE` among
  them), read a Claude login or print a token.
- Outside the repo: the Marketplace publisher, a measurement against the real Claude endpoint beyond `npm run smoke`.
- Cannot go on without the owner: a new host contacted, or anything new kept about the login, that the issue does not settle.
- A fresh worktree needs: `npm ci`.
- Checks for a change: `npm run typecheck` and `npm run test:coverage`; the integration and UI tests ("Local gate") when
  `src/` or `test/` changed; `/security-audit` with CONTRIBUTING.md's "Security review" checklists when the paths it names
  changed. The usage command is this repo's own extension.
