<p align="center">
  <img src="docs/images/banner.png" alt="Claude Limits Meter: your Claude Code 5-hour session and 7-day weekly limits in the VS Code status bar" width="100%">
</p>

<p align="center">
  <a href="https://github.com/albertobaraza/claude-limits-meter/releases"><img src="https://img.shields.io/github/v/release/albertobaraza/claude-limits-meter?label=release&color=e5825d" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.125%2B-62a6ff" alt="VS Code 1.125 or later">
  <img src="https://img.shields.io/badge/runtime%20dependencies-0-3fb950" alt="No runtime dependencies">
  <a href="https://github.com/albertobaraza/claude-limits-meter/blob/HEAD/LICENSE"><img src="https://img.shields.io/badge/license-MIT-8d9db5" alt="MIT license"></a>
</p>

See how much of your [Claude Code](https://code.claude.com) limits you have used, the **5-hour session** and the
**7-day week**, without leaving VS Code: a small item in the status bar, the detail on hover, and charts of how your
usage is growing against a steady pace.

> **Unofficial.** An independent project, not affiliated with or endorsed by Anthropic. It reads an undocumented usage
> endpoint that may change without notice.

## Features

**Always in view.** The status bar shows your session usage (`✦ 42%`), and with two settings the week and the time
until each resets too: `⌚ 42% (2h 13m) · 📅 18% (4d 2h)`. It turns yellow once either window reaches 90%.

| Hover for both windows | Click for the details and the commands |
| :---: | :---: |
| <img src="docs/images/hover.png" alt="The hover: session, weekly and a model's own weekly limit, with the time left and the reset time" width="300"> | <img src="docs/images/menu.png" alt="The menu: a bar for each window, when it was last checked, and the commands" width="520"> |

A model with a weekly limit of its own (such as Fable) is listed too, once you have used it this week.

**Usage charts.** *Show Usage Charts* draws each window's usage since it started against the dashed steady pace that
reaches 100% exactly at the reset, and says where your pace so far would take you. Open it as a tab, or as a view in the
panel that you can drag to the secondary side bar.

<img src="docs/images/charts.png" alt="The session's usage chart: the usage line under the dashed steady pace, with a summary above" width="100%">

Under the charts, **This week in detail** splits the week by model and by product, when your plan reports it:

<img src="docs/images/week-detail.png" alt="This week in detail: a model's own weekly limit, and the week's usage by model and by product" width="100%">

The charts are drawn from the checks the status bar already makes: opening them never asks Claude for anything.

**For scripts and coding agents.** An opt-in `claude-limits` command answers "is there room left?" with its exit status,
so a long job can wait instead of hitting a limit halfway, and Claude Code can [check its own
limits](#let-claude-code-check-its-own-limits) and stop in time.

**Light on Claude, private by design.** One request a minute (by default) while a window is focused, shared by all
your VS Code windows, no telemetry, and no runtime dependencies ([privacy and security](#privacy-and-security)).

## Getting started

1. Install the extension.
2. Sign in to [Claude Code](https://code.claude.com) with a Claude account (the kind that has the 5-hour and weekly
   limits) on the machine where your workspace runs.
3. That's it: the item appears in the status bar. Turn on `claudeLimitsMeter.showWeekly` and
   `claudeLimitsMeter.showResetTime` for the fuller `⌚ 42% (2h 13m) · 📅 18% (4d 2h)`.

Needs VS Code 1.125 or later and a trusted workspace (the extension reads your login, so it does not run in Restricted
Mode). It runs where your Claude Code login lives, so it works in Remote-SSH, WSL and dev containers when you are signed
in **on that host**. The login is read from `~/.claude/.credentials.json` (on Windows `%USERPROFILE%\.claude\.credentials.json`),
or on macOS from the Keychain item `Claude Code-credentials` first: choose *Always Allow* if macOS asks whether
`security` may use it.

## What the status bar shows

| Item | Meaning |
| --- | --- |
| `✦ 42%` | Your 5-hour session usage. |
| `✦ 91%` in yellow | The session or the week has reached 90%. |
| `🕒 42%` | Claude asked for a pause: the last reading is shown, and checks resume by themselves. |
| `🔑 42%` | The stored token has expired. It renews the next time you use Claude Code ([details](#when-the-token-expires)). |
| `👤 –` | No Claude Code login on this machine (an API key alone has none). |
| `⊗ 42%` | The check failed: hover for why, or see *Claude Limits Meter* in the Output panel. |

The numbers are always the last reading, which the hover dates (*Last checked*); `–` stands for one there is none of yet.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `claudeLimitsMeter.showWeekly` | `false` | Show the week next to the session: `⌚ 42% · 📅 18%`. |
| `claudeLimitsMeter.showResetTime` | `false` | Show when each window resets after its usage: `42% (2h 13m)`. |
| `claudeLimitsMeter.resetTimeFormat` | `timeLeft` | `timeLeft` for how long until the reset, `clockTime` for when: `42% (15:40)`, `18% (Mon 03:00)`. |
| `claudeLimitsMeter.pollIntervalSeconds` | `60` | Seconds between checks (60 to 86400). No checks while the window is unfocused. |
| `claudeLimitsMeter.refreshExpiredToken` | `false` | Renew an expired token from here ([read this first](#when-the-token-expires)). User settings only. |
| `claudeLimitsMeter.clientId` | `""` | OAuth client id for the renewal; empty detects it. User settings only. |
| `claudeLimitsMeter.commandLine` | `false` | Let scripts and coding agents read your usage ([below](#from-scripts-and-coding-agents)). User settings only. |

## Commands

From the Command Palette, and all but *Show Menu* from the menu the status bar item opens:

- **Show Menu**: the usage of each window with a bar, its time left and reset time, and the commands below.
- **Refresh Now**: a fresh reading, at most once every 10 seconds and not while Claude asks to wait.
- **Show Usage Charts** / **Show Usage Charts in Panel**: the charts, as a tab or as a view. They send no request.
- **Open Usage in Browser**: [claude.ai/settings/usage](https://claude.ai/settings/usage), Claude's own usage page.
- **Open Credentials File**: the Claude Code login file. It contains live tokens: mind your screen sharing.
- **Open Settings**: this extension's settings.

## From scripts and coding agents

Switch on **`claudeLimitsMeter.commandLine`** in your User settings (it is off by default), and the extension keeps its
last reading in a small folder with a `claude-limits` command beside it:

```console
$ node ~/.local/state/claude-limits-meter/claude-limits.cjs --fresh 120 --max-5h 90 --max-7d 95
5h 42% (resets in 2h 13m) · 7d 18% (resets in 4d 2h) · checked 8s ago
$ echo $?
0
```

The exit status is the answer: **0** there is room, **1** a limit is reached, **2** it cannot tell. Anything but 0 means
"do not start".

| Option | |
| --- | --- |
| `--fresh <seconds>` | The reading must be at most this old (60 or more); if it is older, ask the extension for a new one and wait for it. VS Code must be running, focused or not. |
| `--max-5h <percent>` / `--max-7d <percent>` | Fail when the session / the week is at this percentage or above. |
| `--wait <seconds>` | How long to wait for a fresh reading (15 by default, 120 at most). |
| `--json` | One line of JSON instead of text: `status` (`ok`, `limit`, `stale` or `none`), the reading and its age. |

The folder is `~/.local/state/claude-limits-meter` on Linux, WSL and remote hosts (`$XDG_STATE_HOME` if set),
`~/Library/Application Support/claude-limits-meter` on macOS and `%LOCALAPPDATA%\claude-limits-meter` on Windows. The
command needs [Node.js](https://nodejs.org), never reads your login and never uses the network, and a program can make
the extension ask Claude at most once a minute. [How it works](docs/HOW-IT-WORKS.md#from-the-command-line) has the rest,
including the format of `usage.json` for reading the file yourself.

### Let Claude Code check its own limits

The numbers are your account's 5-hour and 7-day usage, the ones on the status bar, so Claude Code can use them to stop
before a limit cuts it off halfway through a job. There are two ways to set that up.

**Ask it to**, in your `CLAUDE.md`. Claude follows this like any other instruction:

```markdown
Before starting a long task, and between its steps, run
`node ~/.local/state/claude-limits-meter/claude-limits.cjs --fresh 120 --max-5h 85 --max-7d 95`.
If it exits with anything but 0, stop and tell me what it printed.
```

**Make it**, with a [hook](https://code.claude.com/docs/en/hooks) in `~/.claude/settings.json` that runs before every
tool call. Past the limit, the call is refused (exit code 2), and Claude reads why:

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

What Claude then sees:

```text
5h 91% (resets in 1h 59m) · 7d 18% (resets in 3d 23h) · checked 0s ago
claude-limits: the 5-hour session is at 91%, and the limit asked for is 85%
Claude usage limit reached: stop here and tell the user.
```

- The hook blocks only when a limit is reached. If it cannot tell (VS Code is closed, or no fresh reading comes in
  within 5 seconds), it lets the call through, so a closed VS Code never stalls your work.
- `--fresh 120` keeps the reading at most two minutes old, even while VS Code is in the background. The extension still
  asks Claude at most once a minute, however often the hook runs.
- Change the path for your system: `$HOME/Library/Application Support/claude-limits-meter/claude-limits.cjs` on macOS,
  `$LOCALAPPDATA/claude-limits-meter/claude-limits.cjs` on Windows (hooks run in Git Bash there).

## When the token expires

Claude Code's access token lasts a few hours, and Claude Code renews it whenever you use it. The extension re-reads your
login on every check, so it picks up a renewed token by itself; after a long break the item shows `🔑` until you use
Claude Code again.

To renew from here instead, turn on **`claudeLimitsMeter.refreshExpiredToken`**. It is **off by default** because
refresh tokens rotate: if the renewed login cannot be written back, Claude Code may ask you to sign in again (the
extension keeps the new token in memory and warns you). It never writes to the macOS Keychain, so it has no effect on a
login kept there. [Details](docs/HOW-IT-WORKS.md#when-the-token-expires).

## Privacy and security

- Your access token goes **only to `api.anthropic.com`**, to read your usage, and with token renewal on also to
  `console.anthropic.com`. Nothing else is contacted, and there is **no telemetry**. No setting or environment variable
  of the installed extension changes where your token is sent.
- *Open Usage in Browser* hands `https://claude.ai/settings/usage` to your browser and nothing else: no token, reading or
  identifier is added to the address, and the extension never requests that page itself.
- What it keeps on disk holds **no token**: one small file, readable by you only, that lets your VS Code windows share
  their readings and the charts, and with `commandLine` on the command's folder. Your login is never written unless you
  turn on `refreshExpiredToken`, and then only in the credentials file.
- No runtime dependencies, so there is no third-party code in the extension.

[How it works](docs/HOW-IT-WORKS.md) has the detail: when it checks, what it does when Claude asks it to wait, how the
windows share what they find, and what is kept on disk.

## Platforms

Developed and used daily on Linux (WSL). CI runs the tests, and loads the extension in a real VS Code, on Linux, macOS
and Windows, with the Keychain covered by a stubbed `security` command, but it has not yet been used on real Windows or
macOS machines. Reports welcome.

## Feedback and contributing

Found a bug or have an idea? [Open an issue](https://github.com/albertobaraza/claude-limits-meter/issues). To work on
the extension, see [CONTRIBUTING.md](CONTRIBUTING.md); to report a vulnerability, see [SECURITY.md](SECURITY.md).

## Acknowledgements

Thanks to [Claude Usage Bar](https://github.com/Harsh1210/claude-usage-bar) by Harsh Agarwal (MIT): reading its source
helped confirm where Claude Code keeps its login on each platform. It takes a different approach, listening to Claude
Code's own usage responses rather than asking Anthropic, and adds colour alerts and model and context display; worth a
look if you want those.

## License

[MIT](LICENSE)
