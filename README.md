<p align="center">
  <img src="docs/images/banner.png" alt="Claude Limits Meter: your Claude Code 5-hour session and 7-day weekly limits in the VS Code status bar" width="100%">
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=albertobaraza.claude-limits-meter"><img src="https://img.shields.io/badge/VS%20Code-Marketplace-0078d4" alt="Install from the VS Code Marketplace"></a>
  <a href="https://github.com/albertobaraza/claude-limits-meter/releases"><img src="https://img.shields.io/github/v/release/albertobaraza/claude-limits-meter?label=release&color=e5825d" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.125%2B-62a6ff" alt="VS Code 1.125 or later">
  <img src="https://img.shields.io/badge/runtime%20dependencies-0-3fb950" alt="No runtime dependencies">
  <a href="https://github.com/albertobaraza/claude-limits-meter/blob/HEAD/LICENSE"><img src="https://img.shields.io/badge/license-MIT-8d9db5" alt="MIT license"></a>
</p>

How much of your [Claude Code](https://code.claude.com) limits you have used, the **5-hour session** and the **7-day
week**, always in view in the VS Code status bar.

> **Unofficial.** An independent project, not affiliated with or endorsed by Anthropic. It reads an undocumented usage
> endpoint that may change without notice.

## Features

**In the status bar.** Your session usage, `✦ 42%`, and with two settings the week and the time until each resets:
`⌚ 42% (2h 13m) · 📅 18% (4d 2h)`. It turns yellow once either window reaches 90%.

**On hover and on click.** Both windows with their reset times, and a model's own weekly limit once you have used that
model this week.

| Hover | Click |
| :---: | :---: |
| <img src="docs/images/hover.png" alt="The hover: session, weekly and a model's own weekly limit, with the time left and the reset time" width="300"> | <img src="docs/images/menu.png" alt="The menu: a bar for each window, when it was last checked, and the commands" width="520"> |

**Usage charts.** Each window's usage since it started, against the dashed steady pace that reaches 100% exactly at the
reset, and where your pace so far would take you. As a tab, or as a view you can drag to a side bar.

<img src="docs/images/charts.png" alt="The session's usage chart: the usage line under the dashed steady pace, with a summary above" width="100%">

Under them, **This week in detail** splits the week by model and by product, when your plan reports it:

<img src="docs/images/week-detail.png" alt="This week in detail: a model's own weekly limit, and the week's usage by model and by product" width="100%">

**For scripts and coding agents.** An opt-in [`claude-limits` command](#from-scripts-and-coding-agents) answers "is
there room left?" with its exit status, so a long job, or Claude Code itself, stops before a limit cuts it off halfway.

**Light and private.** One request a minute while a window is focused, shared by all your VS Code windows. Your token
goes only to Anthropic, the one thing sent anywhere else is an anonymous daily diagnostic you can switch off, and there
are no runtime dependencies ([privacy and security](#privacy-and-security)).

## Getting started

1. Install [Claude Limits Meter](https://marketplace.visualstudio.com/items?itemName=albertobaraza.claude-limits-meter)
   from the Marketplace.
2. Sign in to [Claude Code](https://code.claude.com) with a Claude account, the kind that has the 5-hour and weekly
   limits (an API key alone has no login to read), on the machine where your workspace runs.

The item appears in the status bar. It needs VS Code 1.125 or later and a trusted workspace, since it reads your login.

It runs where your Claude Code login lives, so it works in Remote-SSH, WSL and dev containers when you are signed in
**on that host**. The login is read from `~/.claude/.credentials.json` (`%USERPROFILE%\.claude\.credentials.json` on
Windows), and on macOS from the Keychain item `Claude Code-credentials` first: choose *Always Allow* if macOS asks
whether `security` may use it.

## What the status bar shows

| Item | Meaning |
| --- | --- |
| `✦ 42%` | Your 5-hour session usage. |
| `✦ 91%` in yellow | The session or the week has reached 90%. |
| `🕒 42%` | Claude asked for a pause: checks resume by themselves. |
| `🔑 42%` | The stored token has expired ([what to do](#when-the-token-expires)). |
| `👤 –` | No Claude Code login on this machine. |
| `⊗ 42%` | The check failed: hover for why, or see *Claude Limits Meter* in the Output panel. |

The number is always the last reading, which the hover dates; `–` stands for one there is none of.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `claudeLimitsMeter.showWeekly` | `false` | Show the week next to the session. |
| `claudeLimitsMeter.showResetTime` | `false` | Show when each window resets, after its usage. |
| `claudeLimitsMeter.resetTimeFormat` | `timeLeft` | `timeLeft` for how long until the reset, `clockTime` for when: `42% (15:40)`, `18% (Mon 03:00)`. |
| `claudeLimitsMeter.pollIntervalSeconds` | `60` | Seconds between checks (60 to 86400). No checks while the window is unfocused. |
| `claudeLimitsMeter.checkWhenUnfocused` | `false` | Keep checking while the window is unfocused, for when you use Claude Code in a terminal outside VS Code. |
| `claudeLimitsMeter.refreshExpiredToken` | `false` | Renew an expired token from here ([read this first](#when-the-token-expires)). |
| `claudeLimitsMeter.clientId` | `""` | OAuth client id for the renewal; empty detects it. |
| `claudeLimitsMeter.commandLine` | `false` | Let scripts and coding agents read your usage ([below](#from-scripts-and-coding-agents)). |
| `claudeLimitsMeter.telemetry` | `true` | Send anonymous diagnostics, about once a day ([what is sent](#privacy-and-security)). |

The last four are read from your User settings only: a workspace cannot change them.

## Commands

From the Command Palette, under *Claude Limits Meter*. Clicking the status bar item runs the first, whose menu lists the
rest except the charts' panel view:

- **Show Menu**: each window with a bar, its time left and its reset time.
- **Refresh Now**: a fresh reading, at most once every 10 seconds and not while Claude asks to wait.
- **Show Usage Charts** / **Show Usage Charts in Panel**: the charts, as a tab or as a view. They send no request.
- **Open Usage in Browser**: [claude.ai/settings/usage](https://claude.ai/settings/usage), Claude's own usage page.
- **Open Credentials File**: the Claude Code login file. It contains live tokens: mind your screen sharing.
- **Open Settings**: this extension's settings.
- **Report a Problem**: a report to paste into an issue: your system, the versions, where the login was found, the state
  and the last log lines. No token and no usage numbers. It is shown and copied, and sent only if you send it.

## From scripts and coding agents

With **`claudeLimitsMeter.commandLine`** on, the extension keeps its last reading in a small folder, with a
`claude-limits` command beside it:

```console
$ node ~/.local/state/claude-limits-meter/claude-limits.cjs --fresh 120 --max-5h 90 --max-7d 95
5h 42% (resets in 2h 13m) · 7d 18% (resets in 4d 2h) · checked 8s ago
$ echo $?
0
```

The exit status is the answer: **0** there is room, **1** a limit is reached, **2** it cannot tell. Anything but 0 means
"do not start". A window that has reset since the reading was taken prints as `5h – (has reset)` and reaches no limit.

| Option | |
| --- | --- |
| `--fresh <seconds>` | The reading must be at most this old (60 or more); if it is older, ask the extension for a new one and wait for it. VS Code must be running, focused or not. |
| `--max-5h <percent>` / `--max-7d <percent>` | Fail when the session / the week is at this percentage or above. |
| `--wait <seconds>` | How long to wait for a fresh reading (15 by default, 120 at most). |
| `--json` | One line of JSON instead of text: `status` (`ok`, `limit`, `stale` or `none`), the reading and its age. |

| System | Folder |
| --- | --- |
| Linux, WSL, remote hosts | `~/.local/state/claude-limits-meter` (under `$XDG_STATE_HOME` if set) |
| macOS | `~/Library/Application Support/claude-limits-meter` |
| Windows | `%LOCALAPPDATA%\claude-limits-meter` |

The command needs [Node.js](https://nodejs.org). It never reads your login and never uses the network, and a program
can make the extension ask Claude at most once a minute.

**Let Claude Code check its own limits** with a line in your `CLAUDE.md`:

```markdown
Before starting a long task, and between its steps, run
`node ~/.local/state/claude-limits-meter/claude-limits.cjs --fresh 120 --max-5h 85 --max-7d 95`.
If it exits with anything but 0, stop and tell me what it printed.
```

To enforce it instead of asking, [a hook](docs/HOW-IT-WORKS.md#a-claude-code-hook) refuses every tool call past the
limit. [How it works](docs/HOW-IT-WORKS.md#from-the-command-line) also has the format of `usage.json`, for reading the
file yourself.

## When the token expires

Claude Code's access token lasts a few hours, and Claude Code renews it whenever you use it. The extension re-reads your
login on every check, so it picks up a renewed token by itself; after a long break the item shows `🔑` until you use
Claude Code again.

To renew from here instead, turn on **`claudeLimitsMeter.refreshExpiredToken`**. It is off by default because refresh
tokens rotate: if the renewed login cannot be written back, Claude Code may ask you to sign in again (the extension
keeps the new token in memory and warns you). It never writes to the macOS Keychain, so it has no effect on a login kept
there. [Details](docs/HOW-IT-WORKS.md#when-the-token-expires).

## Privacy and security

- Your access token goes **only to `api.anthropic.com`**, to read your usage, and with token renewal on also to
  `console.anthropic.com`. No setting or environment variable of the installed extension changes where your token is
  sent.
- **Anonymous diagnostics** go to the extension's own endpoint, `claude-limits-meter-telemetry-hwj7m7sjcq-uc.a.run.app` (Google
  Cloud Run), and nothing else is contacted. They are how we learn whether the extension works on systems we cannot try
  ourselves. At most once a day, and once more for each new kind of failure that day, it sends:
  - your system (Linux, macOS or Windows), its architecture, and the kind of remote, if any (WSL, SSH, a container);
  - the versions of VS Code and of the extension;
  - where your Claude Code login was found (the Keychain, the file, nowhere), never the login;
  - whether reading your usage worked, and for a failure its kind (`http-500`, `timeout`), never its text;
  - which settings are on, as yes or no.

  **Never** a token, a usage number, a path, a name, or anything that identifies you, your machine or your
  installation, and the endpoint keeps no address. A notice says so once, and nothing is sent until ten minutes after
  it; each event sent is written in the *Claude Limits Meter* Output channel. To switch it off, turn off
  **`claudeLimitsMeter.telemetry`**; nothing is sent either unless VS Code's own `telemetry.telemetryLevel` is `all`.
  The endpoint's code is [in this repository](telemetry/).
- *Open Usage in Browser* and *Report a Problem* each hand a fixed address to your browser: no token, reading or
  identifier is added to it, and the extension never requests those pages itself. The report is yours to paste.
- What it keeps on disk holds **no token**: one small file, readable by you only, through which your VS Code windows
  share their readings and the charts, and with `commandLine` on the command's folder. Your login is never written
  unless you turn on `refreshExpiredToken`, and then only in the credentials file.
- No runtime dependencies, so there is no third-party code in the extension.

[How it works](docs/HOW-IT-WORKS.md) has the detail: when it checks, what it does when Claude asks it to wait, how the
windows share what they find, and what is kept on disk.

## Feedback and contributing

Found a bug or have an idea? [Open an issue](https://github.com/albertobaraza/claude-limits-meter/issues); **Report a
Problem** in the menu writes the details for you. Reports from Windows and macOS are especially welcome: CI tests all
three systems in a real VS Code, but daily use so far is on Linux (WSL). To work on the extension, see [CONTRIBUTING.md](CONTRIBUTING.md); to report a vulnerability,
[SECURITY.md](SECURITY.md).

Thanks to [Claude Usage Bar](https://github.com/Harsh1210/claude-usage-bar) by Harsh Agarwal (MIT), whose source helped
confirm where Claude Code keeps its login on each platform.

[MIT](LICENSE) licensed.
