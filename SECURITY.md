# Security policy

## What this extension handles

Your Claude Code login: it reads it, and sends the access token only to Anthropic. Its anonymous diagnostics go to an
endpoint of its own and carry nothing of the login. The README's
["Privacy and security"](README.md#privacy-and-security) is the authoritative list of what goes where and what is kept.

## Reporting a vulnerability

Please do **not** open a public issue for a security problem. Use GitHub's private reporting: the repository's
**Security** tab > **Report a vulnerability**. Include what you found, how to reproduce it and what it lets an attacker do.

You can expect an answer within a week. A fix goes out as a new version; the release notes say what was wrong once a
fixed version is available.

## In scope

- Anything that leaks, logs or sends a token somewhere other than the hosts the README names.
- Writing to a credentials file or the Keychain when `refreshExpiredToken` is off, or corrupting the file when it is on.
- Markdown, HTML or command injection through the status-bar tooltip, the menu or the charts' page.
- With `claudeLimitsMeter.commandLine` on: a token or a fingerprint of one in the folder other programs read, the
  `claude-limits` command reading a login or using the network, or a way to make the extension ask Claude more often
  than once a minute through it.
- A diagnostics event that carries a token, a usage number, a path or anything that identifies a person, a machine or
  an installation; one sent with `claudeLimitsMeter.telemetry` off, with VS Code's own telemetry below `all`, or before
  the notice; or a way to make the endpoint in `telemetry/` store anything but such an event.
- A packaged `.vsix` that contains more than the extension (secrets, sources, tooling).

## Out of scope

- The usage endpoint being undocumented or changing: that breaks the extension, not your security.
- Anything that requires an attacker who can already read your home directory: the login is a plain file readable by you.
