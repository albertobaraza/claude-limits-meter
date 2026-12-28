# How it works

The details behind the [README](../README.md): exactly when the extension asks Claude, what it does about a rate limit,
and what it keeps on disk. To work on the code, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## The status bar item

- Whatever the state, the item keeps the layout your settings ask for, with the state's mark in front of the numbers:
  with `showWeekly` and `showResetTime` on, an expired token reads `🔑 ⌚ 42% (2h 13m) · 📅 18% (4d 2h)`.
- A `–` also stands for a window that has reset since the last reading was taken.
- *Refresh Now* puts a spinning icon in front of the same text until its check is done, and `✦ …` means the first check
  is running.
- With `resetTimeFormat` set to *Reset time*, the status bar shows the time a window resets at, with the weekday when it
  is not today; the hover and the click menu always show both the time left and the reset time.

## Checks

- The extension reads your Claude Code login and asks Anthropic's usage endpoint (`/api/oauth/usage`) for the 5-hour
  session and the 7-day week.
- It checks every `claudeLimitsMeter.pollIntervalSeconds`: a value outside 60 to 86400 is clamped, and anything that is
  not a number means 60.
- A window that is not focused does not check on its timer. It checks once when it starts, when a program asks through
  the [command line](#from-the-command-line), and at once when it is focused again if its last check is older than the
  interval.
- `claudeLimitsMeter.checkWhenUnfocused` keeps the timer going in a window that is not focused, at the same interval:
  for when Claude Code runs in a terminal outside VS Code. It is off by default, since it asks Claude all day for a
  status bar nobody may be looking at.

## Rate limits

The usage endpoint answers `429` when it is asked too often, and the extension is careful not to make that worse:

- *Refresh Now* asks the API at most once every 10 seconds; in between it shows what it already has.
- After a `429` the item shows a clock icon with the last reading, and the extension retries by itself. It waits for
  the time Claude asks for (`Retry-After`), or 2 minutes when Claude gives none, doubling on every further `429` up to
  30 minutes. *Refresh Now* does not ask again before that.
- The endpoint sends `Retry-After: 0` with its `429`s, which is not a wait: a `Retry-After` of under 5 seconds counts
  as no hint.

## Several VS Code windows

Every VS Code window runs its own copy of the extension, with its own timer. Windows on the same machine (and so the same
login) share what they find out through a small file in the extension's storage folder, so that together they ask Claude
about as often as one and all show the same numbers:

- A window that just took a reading lets the others show it instead of asking again.
- A window told to wait by a `429` makes the others wait too, so switching windows never asks again in the middle of a wait.
- Every window watches that file, so all of them show the newest reading as soon as any one takes it, an unfocused window
  included. Following the others sends no request.
- *Refresh Now* still asks for a fresh reading unless another window took one in the last 10 seconds.

The file holds:

- the last reading, with what it said about the week beyond its total (the limits models have of their own and the
  week's usage by product, for *This week in detail*);
- the readings of the current 5-hour and 7-day windows, for the charts: a new point only when the percentage changes or
  after a gap, dropped when Claude reports a new window, so it never grows past one window's worth;
- the time a `429` says to wait until;
- a one-way fingerprint of the login (a truncated SHA-256 of the access token), so a reading is never shown for another
  account.

It holds **no token**, it is readable by you only (mode 600), and if it cannot be read or written the extension works as
if there were no other windows. When there is no login any more (you signed out of Claude Code), the next check removes
it. Only when that is sure: not when the macOS Keychain could not be asked, or the credentials file is there and could
not be read.

Claude Code renews its token every few hours, and the fingerprint changes with it. The charts carry on across that: a
window's points are kept when the first reading under the new token is plainly of the same window (it resets at the same
time, and no less of it is used). Anything else, such as another account, starts its charts from nothing.

## From the command line

With `claudeLimitsMeter.commandLine` on, the extension also serves other programs on the machine (the
[README](../README.md#from-scripts-and-coding-agents) has the command, its options and the folder's path):

- The folder is where each system keeps a program's state, not VS Code's storage folder, whose path depends on which
  VS Code it is. It is made readable by you only, and the extension writes nothing into a folder that is a link to
  somewhere else or that belongs to another account.
- `usage.json` holds the reading the status bar has: `checkedAt`, and `percent` and `resetsAt` for `fiveHour` and
  `sevenDay`. Every check writes it. It has no token and, unlike the file the windows share, no fingerprint of the login.
  When there is no login at all the file is removed, so a program never acts on a reading taken for a login that is gone.
- `claude-limits.cjs` is a launcher the extension writes each time it starts. It runs the command inside the installed
  extension, whose own path changes with every version. On Linux and macOS it is executable, so it also runs without
  the `node` in front.
- With no option the command prints the last reading, whatever its age. Use `--fresh` when the answer matters: unless
  `checkWhenUnfocused` is on, VS Code does not check while it is not focused, which is exactly when an agent is working
  by itself.
- A window that has reset since the reading was taken has no number any more: it prints as `– (has reset)`, and
  `--max-5h` and `--max-7d` do not count it, so an old reading of a window that is over never says "limit reached".
- `--fresh` asks for a new reading by leaving a file named `refresh-request` in the folder. Every window watches the
  folder and exactly one takes the request (the one that creates `refresh-request.taken`, which only one can), and that
  one checks, **focused or not**. The answer is the usage file changing.
- A request is answered a minute after the last check at the earliest, and never during a wait after a `429`, so a
  program cannot make the extension ask Claude more often than the status bar's own checks do. Too early, the request
  stays for a window that may answer it; if none does within `--wait` seconds, the command takes it back, so that it is
  not answered hours later, and exits with 2. The same happens when VS Code is not running.
- Each VS Code window that has the setting on leaves an empty file named after its process id in `holders/`. Switching
  the setting off removes the folder unless one of those processes is still running: a window of another profile, with
  settings of its own, that still has the setting on. A window that has it on puts the folder back at its next check if
  it was removed anyway.
- Uninstalling the extension while the setting is on leaves the folder behind: delete it by hand.

### A Claude Code hook

A [hook](https://code.claude.com/docs/en/hooks) in `~/.claude/settings.json` runs before every tool call. Past the limit,
the call is refused (exit code 2), and Claude reads why:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "out=$(node \"$HOME/.local/state/claude-limits-meter/claude-limits.cjs\" --fresh 120 --wait 5 --max-5h 85 --max-7d 95 2>&1); [ $? -eq 1 ] || exit 0; echo \"$out\" >&2; echo 'Claude usage limit reached: stop here and tell the user.' >&2; exit 2"
          }
        ]
      }
    ]
  }
}
```

```text
5h 91% (resets in 1h 59m) · 7d 18% (resets in 3d 23h) · checked 0s ago
claude-limits: the 5-hour session is at 91%, and the limit asked for is 85%
Claude usage limit reached: stop here and tell the user.
```

- It blocks only when a limit is reached. If it cannot tell (VS Code is closed, or no fresh reading comes in within 5
  seconds), it lets the call through, so a closed VS Code never stalls your work.
- Change the path for your system: `$HOME/Library/Application Support/claude-limits-meter/claude-limits.cjs` on macOS,
  `$LOCALAPPDATA/claude-limits-meter/claude-limits.cjs` on Windows (hooks run in Git Bash there).

## When the token expires

`claudeLimitsMeter.refreshExpiredToken` makes the extension renew an expired token itself, instead of waiting for Claude
Code to do it. It is **off by default**:

- Refresh tokens rotate. If the renewed login cannot be written back, Claude Code may ask you to sign in again: the
  extension retries, keeps the new token in memory, and warns you. If Claude Code or another window saved a login while the
  renewal was in flight, that login is kept and nothing is overwritten, but two programs renewing the same token at the same
  moment can still sign one of them out.
- It uses Claude Code's own OAuth client id, detected from the installed Claude Code extension (or set with
  `claudeLimitsMeter.clientId`).
- It never writes to the macOS Keychain, so it has no effect on a login stored there.
- When a renewal rewrites a credentials file that other users could read, the file is made readable by you only (mode 600).

## Anonymous diagnostics

The extension tells its own endpoint, once a day, which system it runs on and whether reading your usage worked. Nobody
here can try it on every system, and this is how a release that breaks on one of them is noticed. The README's
[Privacy and security](../README.md#privacy-and-security) lists what is sent; this is how.

- **When.** After a check, if the day (UTC) has had no event yet from this machine, a `daily` event goes; after it, anything
  but a good reading that the day's events have not told yet (no login, an expired token, a pause Claude asked for, an
  error of a new kind) goes as a `problem` event, four a day at most. An event the endpoint did not take is not sent again.
- **What.** One small JSON object, every field one of a fixed list of values:

  ```json
  {"v":1,"event":"daily","extension":"0.14.0","vscode":"1.125.0","platform":"darwin","arch":"arm64","remote":"none","login":"keychain","status":"ok","settings":{"showWeekly":true,"showResetTime":false,"clockTime":false,"checkWhenUnfocused":false,"refreshExpiredToken":false,"commandLine":false,"customInterval":false}}
  ```

  There is nothing in it to tell one machine from another, so two events cannot be linked to each other or to you.
- **Before the first one.** A notice says what is sent, once, with **Turn Off** and **Details**. Nothing is sent until
  ten minutes after it went up, so switching it off comes first for whoever wants to.
- **Switching it off.** `claudeLimitsMeter.telemetry` in your User settings; a workspace cannot change it. It also
  follows VS Code's own switch: nothing is sent unless `telemetry.telemetryLevel` is `all`.
- **Seeing it.** Each event sent is written, whole, in the *Claude Limits Meter* Output channel.
- **Where it goes.** A server of one file on Google Cloud Run, [in this repository](../telemetry/), which checks each
  field against the same lists, keeps the event as one log line for 30 days, and keeps neither the caller's address nor
  anything else about the request.
