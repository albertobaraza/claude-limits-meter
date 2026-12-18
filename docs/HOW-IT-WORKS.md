# How it works

The details behind the [README](../README.md), for anyone who wants to know exactly when the extension asks Claude, what it
does about a rate limit, and what it keeps on disk. To work on the code, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## The status bar item

- Whatever the state, the item keeps the layout your settings ask for, with the state's mark in front of the numbers:
  with `showWeekly` and `showResetTime` on, an expired token reads `🔑 ⌚ 42% (2h 13m) · 📅 18% (4d 2h)`.
- The numbers are the last reading, which the hover dates (*Last checked*). A `–` stands for one there is none of yet,
  or for a window that has reset since that reading was taken.
- *Refresh Now* puts a spinning icon in front of the same text until its check is done, and `✦ …` means the first check
  is running.
- With `resetTimeFormat` set to *Reset time*, the status bar shows the time a window resets at, with the weekday when it
  is not today; the hover and the click menu always show both the time left and the reset time.

## Checks

- The extension reads your Claude Code login and asks Anthropic's usage endpoint (`/api/oauth/usage`, undocumented, so it
  may change without notice) for the 5-hour session and the 7-day week.
- It checks every `claudeLimitsMeter.pollIntervalSeconds` (60 by default; 60 to 86400, a value outside that is clamped and
  anything that is not a number means 60). A window that is not focused does not check, and checks at once when it is
  focused again if its last check is older than the interval.
- The login is re-read on every check, so a token that Claude Code renewed meanwhile is picked up with no action here.

## Rate limits

The usage endpoint answers `429` when it is asked too often, for example by clicking *Refresh Now* several times in a row.
The extension is careful not to make that worse:

- *Refresh Now* asks the API at most once every 10 seconds; in between it just shows what it already has.
- After a `429` the item shows a clock icon with the last reading, and the extension retries by itself. It waits for
  the time Claude asks for (`Retry-After`), or 2 minutes when Claude gives none, doubling on every further `429` up to
  30 minutes. *Refresh Now* does not ask again before that, and the normal checks resume by themselves.
- Claude's usage endpoint sends `Retry-After: 0` with its `429`s, which is not a wait. A `Retry-After` of under 5 seconds
  counts as no hint, so the 2 minutes (and the doubling) apply.

## Several VS Code windows

Every VS Code window runs its own copy of the extension, with its own timer. Windows on the same machine (and so the same
login) share what they find out through a small file in the extension's storage folder, so that together they ask Claude
about as often as one and all show the same numbers:

- A window that just took a reading lets the others show it instead of asking again.
- A window told to wait by a `429` makes the others wait too, so switching windows never asks again in the middle of a wait.
- Every window watches that file, so all of them show the newest reading as soon as any one takes it, an unfocused window
  included. Following the others sends no request.
- *Refresh Now* still asks for a fresh reading unless another window took one in the last 10 seconds.

The file holds the last reading (with what it said about the week beyond its total: the limits models have of their own
and the week's usage by product, for *This week in detail* under the charts), the readings of the current 5-hour and 7-day windows (for *Show Usage Charts*: a new
point only when the percentage changes or after a gap, and a window's points are dropped when Claude reports a new
window, so it never grows past one window's worth), the time a `429` says to wait until, and a one-way fingerprint of the login (a truncated
SHA-256 of the access token, so a reading is never shown for another account). It holds **no token**, it is readable by you
only (mode 600), and if it cannot be read or written the extension works as if there were no other windows.

Claude Code renews its token every few hours, and the fingerprint changes with it. The charts carry on across that: a
window's points are kept when the first reading under the new token is plainly of the same window (it resets at the same
time, and no less of it is used). Anything else, such as another account, starts its charts from nothing.

## From the command line

With `claudeLimitsMeter.commandLine` on, the extension also serves other programs on the machine: a script, or a coding
agent that wants to know whether there is room before it starts. It is **off by default**, and only your User settings
can switch it on: a workspace's `.vscode/settings.json` is ignored for it.

- The folder is where each system keeps a program's state (the [README](../README.md#from-scripts-and-coding-agents) lists
  the paths), not VS Code's storage folder, whose path depends on which VS Code it is. It is made readable by you only,
  and the extension writes nothing into a folder that is a link to somewhere else or that belongs to another account.
- `usage.json` holds the reading the status bar has: `checkedAt`, and `percent` and `resetsAt` for `fiveHour` and
  `sevenDay`. Every check writes it. It has no token and, unlike the file the windows share, no fingerprint of the login.
  When there is no login at all the file is removed, so a program never acts on a reading taken for a login that is gone.
- `claude-limits.cjs` is a launcher the extension writes each time it starts. It runs the command inside the installed
  extension, whose own path changes with every version.
- A program asks for a fresh reading by leaving a file named `refresh-request` in the folder, which is what
  `claude-limits --fresh` does. Every window watches the folder, one of them takes the request (the one that creates
  `refresh-request.taken`, which only one can, decides which; it removes the request, then the claim), and that one checks,
  **focused or not**. The answer is the usage file changing.
- A request is answered a minute after the last check at the earliest, and never during a wait after a `429`. Too early,
  it is taken and not answered: the program sees no new reading and exits with 2. So a program cannot make the extension
  ask Claude more often than the status bar's own checks do.
- The command reads the folder and nothing else: no login, no network. If VS Code is not running nobody answers, and the
  command takes its request back after `--wait` seconds so that it is not answered hours later.
- The command needs [Node.js](https://nodejs.org) on your `PATH`. On Linux and macOS the launcher is executable, so it
  also runs without the `node` in front.
- With no option it prints the last reading, whatever its age. Use `--fresh` when the answer matters: VS Code does not
  check while it is not focused, which is exactly when an agent is working by itself.
- Uninstalling the extension while the setting is on leaves the folder behind: delete it by hand.
- Each VS Code window that has the setting on leaves an empty file named after its process id in `holders/`. Switching
  the setting off removes the three files, and the folder if nothing else is in it, unless one of those processes is
  still running: a window of another profile, with settings of its own, that still has the setting on. A file left by a
  window that is gone counts for nothing. A window that has the setting on puts the folder back at its next check if it
  was removed anyway.

## When the token expires

Claude Code's access token lasts a few hours and Claude Code renews it whenever it is used, so normally there is nothing to
do. If you have not used Claude Code for a while the item shows a key (`🔑`) until you do.

`claudeLimitsMeter.refreshExpiredToken` makes the extension renew an expired token itself. It is **off by default**:

- Refresh tokens rotate. If the renewed login cannot be written back, Claude Code may ask you to sign in again: the
  extension retries, keeps the new token in memory, and warns you. If Claude Code or another window saved a login while the
  renewal was in flight, that login is kept and nothing is overwritten, but two programs renewing the same token at the same
  moment can still sign one of them out.
- It uses Claude Code's own OAuth client id, detected from the installed Claude Code extension (or set with
  `claudeLimitsMeter.clientId`).
- It never writes to the macOS Keychain, so it has no effect on a login stored there.
- Only your User settings can switch it on: a workspace's `.vscode/settings.json` is ignored for it, so a repository cannot
  enable it.
- When a renewal rewrites a credentials file that other users could read, the file is made readable by you only (mode 600).

## Where it connects

Only `api.anthropic.com` (the usage) and, with renewal on, `console.anthropic.com`. There is no telemetry. No setting or
environment variable of the installed extension changes where a token is sent: only a VS Code test host can point the
extension at a fake API, and only one on the same machine.
