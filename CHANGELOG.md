# Changelog

All notable changes to this extension are documented here, following
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.14.0] - 2026-12-29

### Added

- **Anonymous diagnostics, which you can switch off.** At most once a day, and once more for each new kind of failure, the extension now tells its own endpoint which system it runs on (Linux, macOS or Windows, its architecture, the kind of remote), the versions of VS Code and of the extension, where your Claude Code login was found, whether reading your usage worked, and which settings are on. It is how we learn that it works on the systems we cannot try ourselves. It never sends a token, a usage number, a path, a name or anything that identifies you, your machine or your installation, and the endpoint keeps no address. A notice tells you once, and nothing is sent until ten minutes after it. To switch it off, turn off **`claudeLimitsMeter.telemetry`**; nothing is sent either unless VS Code's own `telemetry.telemetryLevel` is `all`. Each event sent is written in the *Claude Limits Meter* Output channel, and *Privacy and security* in the README has the full list.
- **Claude Limits Meter: Report a Problem**, also in the click menu, writes what we need to help you: your system, the versions of VS Code and of the extension, where your Claude Code login was found, the state the extension is in, your settings and its last log lines. It holds no token and no usage numbers, and your home folder is written `~`. The report is shown and copied to the clipboard, with a button that opens a new issue on GitHub to paste it into: nothing is sent unless you send it.
- **`claudeLimitsMeter.checkWhenUnfocused`**: keep checking while the VS Code window is not focused, at the same interval. For when you use Claude Code in a terminal outside VS Code and want the status bar to keep up. It is off by default, since it asks Claude as often in the background as in the foreground.

### Fixed

- The status bar no longer keeps the old percentage of a session or a week that has reset since the last reading. In a window nobody had focused for a while it could stand there for hours, in yellow if it was high; it now shows `–` until the next check.
- `claude-limits` no longer answers "limit reached" from an old reading of a session or a week that has reset since: that window prints as `– (has reset)` and reaches no limit, so a script or a Claude Code hook is not stopped by a limit that is over.
- After you sign out of Claude Code, the last reading and the charts' history are removed from the file the VS Code windows share, instead of staying on disk.
- The extension starts for a user with no home folder (a container run under an arbitrary user id) instead of failing.
- **Claude Limits Meter: Open Credentials File** on a Mac with no credentials file says that Claude Code keeps its login in the Keychain there, instead of telling you to sign in.

## [0.13.1] - 2026-12-18

### Changed

- The extension's page is shorter and easier to scan: a banner, screenshots of the hover, the click menu and the usage charts, and the settings and commands in brief. The finer points (the command line's details, what the status bar shows in each state) are in *How it works* on GitHub.
- The Marketplace page's header takes the banner's dark blue.
- *Let Claude Code check its own limits* shows how to make Claude Code stop before a limit cuts a job off halfway, with `claude-limits`: a line for your `CLAUDE.md`, or a hook that refuses its next step once the session or the week is past the percentage you choose.

## [0.13.0] - 2026-12-18

### Added

- **Claude Limits Meter: Show Usage Charts in Panel** shows the usage charts as a **Claude Usage** view in the panel, beside the terminal and the debug console. Like any view, you can drag it to the secondary side bar, and VS Code keeps it where you put it. It is hidden until you run the command once, and it asks Claude for nothing, like the charts' tab.

### Changed

- The usage charts' tab has an icon of its own instead of none.
- In a narrow tab or side bar the charts are drawn for its width, so their labels stay readable instead of shrinking with the chart.

## [0.12.0] - 2026-12-13

### Added

- **This week in detail**, under the usage charts, when your plan gives it: a meter for each weekly limit a model has of its own (such as Opus), with when it resets, and how the week's usage splits by model and by product (Claude Code, chats and so on), each as a bar in parts with the numbers under it. It shows what the last reading said, and comes with the checks the extension already makes: there is no extra request for it.
- The hover and the click menu list a model's own weekly limit under the session and the week, for example `Weekly Opus`, once you have used that model this week. A model you have not used is left out. The status bar text and its colour still follow the session and the week only.

### Changed

- The usage charts are centred in their tab instead of sitting at its left edge.
- *Readings* no longer has a row for each stretch without readings, nor one for the same percentage read again after it: it lists only the times the usage changed.
- The charts' legend names the dotted line, *No readings for a while*, only when a chart draws one.
- With `claudeLimitsMeter.commandLine` on, the Output channel says when a reading could not be written to the file `claude-limits` reads.

### Fixed

- On Windows, a reading was lost when a program was reading the file it had to be written to at that very moment: Windows does not let a file be replaced while it is open. `claude-limits --fresh`, which reads the file again and again while it waits, could wait its whole time and give up although the extension had taken the fresh reading; a reading could also fail to reach your other VS Code windows and the usage charts. The extension now tries again for a moment, until the file is free.

## [0.11.4] - 2026-12-13

### Changed

- The status bar keeps the layout your settings ask for in every state, not only when a check works. With `claudeLimitsMeter.showWeekly` and `claudeLimitsMeter.showResetTime` on, an expired login now reads `🔑 ⌚ 42% (2h 13m) · 📅 18% (4d 2h)` instead of `✦ !`. The state is the icon in front: a key for an expired login, a person for no login, the clock for a rate limit and an error mark for a failed check, the same icons the hover and the click menu use. The numbers are the last reading, which the hover dates; a `–` stands for one there is none of yet, or for a window that has reset since that reading.
- The text turns yellow from 90% whenever it shows a number that high, an expired login or a failed check included.
- Refresh Now puts a spinning icon in front of the text until its check is done, instead of replacing the text with `…`.
- A screen reader also hears the last reading when the login has expired or a check failed.

## [0.11.3] - 2026-12-13

### Fixed

- With VS Code profiles that keep settings of their own, opening a window of a profile with `claudeLimitsMeter.commandLine` off removed the folder that windows of another profile, with it on, were using: `claude-limits` lost its reading and stopped getting fresh ones until those windows were restarted. The folder now stays while any running VS Code window has the setting on, and is removed when the last one switches it off. If it is removed anyway, a window that has the setting on puts it back at its next check.

## [0.11.2] - 2026-12-13

### Changed

- The charts' time axis now marks where a window starts or ends when that is far from the nearest mark, with its time. A session that resets at 23:50 ends with `23:50` instead of stopping at `23:00`; the week gets the same when an end is most of a day from midnight, for example `Mon 18:00`.
- The bars in the click menu are drawn as segments, `▰▰▰▰▱▱▱▱▱▱`, instead of blocks and shades, which looked grainy in the menu's font.
- When several VS Code windows start together, only one of them asks Claude for your usage. The others wait a moment and show its reading, instead of all asking in the same second.
- A usage charts tab that is hidden behind another tab is no longer redrawn every minute; it is drawn when you come back to it.
- On macOS, when the Keychain holds no Claude Code login, each check starts one `security` process instead of two.

### Fixed

- The usage charts started over every time Claude Code renewed its login, which it does every few hours, so the weekly chart never showed more than the last few hours. A window's line now carries on across a renewal.
- A VS Code window that was not focused kept showing its old reading after Claude Code renewed its login, until you clicked into it. It now follows your other windows again.
- When a login expired and you then signed in to another Claude account, the previous account's usage could appear under the new one, and be shared with your other windows, until the first successful check.
- Refresh Now, and coming back to a window, sometimes did nothing: the extension took its own last reading for a fresh one. Refresh Now also no longer says to wait while a check is already running.
- `claude-limits --fresh` could wait its whole time and give up when the request arrived a little too soon after the last check. The window now answers it as soon as it may.
- Switching `claudeLimitsMeter.commandLine` off while VS Code was closed left its folder and the `claude-limits` command behind, with an old reading. They are removed the next time VS Code starts.
- A damaged file shared by your windows, or one written while the clock was wrong, could leave the status bar rate limited without ever asking again, or the usage charts tab blank.
- The extension failed to start in a container whose user has no name on the system.
- The line above a chart said `1 points over the steady pace`.

## [0.11.1] - 2026-12-12

### Changed

- The usage charts are easier to read. The line is drawn in Claude's orange over a soft fill, and the stretches when nobody was checking are no longer hatched across the whole chart: the line turns dotted only across a break long enough to see (about 6 minutes of the session, 3 hours of the week). A vertical line marks the current time only when the last reading is that old; otherwise the dot at the end of the line is now.
- *Readings* lists one time per row, when each new percentage was first read, with a row for each long stretch without readings, instead of time ranges. Its toggle looks and behaves like a link.

## [0.11.0] - 2026-12-04

### Added

- **Show Usage Charts**, in the click menu and the Command Palette, opens a tab with a line chart for the 5-hour session and one for the 7-day week. Each one shows how your usage grew since the window started, against a dashed line from 0% at the start to 100% at the reset: the steady pace that uses the whole limit exactly when it resets. Above each chart, a line says how many points over or under that pace you are and where your pace so far would take you, for example `At this pace, 100% at 17:40` or `about 77% at the reset`. Hover the line to see what was read when, or open *Readings* for the numbers as a table.
- The charts use only the checks the extension already makes while a VS Code window is focused. Opening or watching them never asks Claude for anything. A stretch when nobody was checking is drawn hatched, as a gap. A window's line is cleared when the window resets, so nothing builds up over time. The readings are kept in the small file your VS Code windows already share, which still holds no token.

## [0.10.1] - 2026-11-30

### Changed

- The extension's settings are now in three groups, in the order you are likely to need them: Display (`showWeekly`, `showResetTime`, `resetTimeFormat`, `pollIntervalSeconds`), Token renewal (`refreshExpiredToken`, `clientId`) and Command line (`commandLine`). Their descriptions are shorter, with a link to the README for the details.
- The hover and the click menu now explain a state in the same words: a short title such as **Token expired** or **Rate limited**, then what to do about it. The menu also shows a Loading line while the first reading is on its way.
- On macOS, checking the Keychain usually starts one `security` process per check instead of two.
- With `refreshExpiredToken` on, the extension no longer re-reads Claude Code's files to find its client id every time renewal is tried. It looks again after Claude Code is updated.

### Fixed

- With several VS Code windows open, `claude-limits --fresh` could wait its whole time and give up. A window that was not allowed to check yet took the request without answering it. Now it leaves the request for a window that can answer.
- A window could write an older reading over a newer one in the file `claude-limits` reads.
- After you signed in to another Claude account, the previous account's usage could stay on the bar, and be shared with your other windows, until the next successful check.
- Switching `claudeLimitsMeter.commandLine` on and quickly off again could leave its folder and command behind.
- Clicking Refresh Now while an automatic check was already running could show a reading up to a minute old instead of a fresh one.
- The `claude-limits` command said the extension had been updated or removed whenever it failed to start, even when that was not the cause.

## [0.10.0] - 2026-11-29

### Added

- A new setting, `claudeLimitsMeter.resetTimeFormat`, to choose how `claudeLimitsMeter.showResetTime` shows when each window resets in the status bar: the time left, as before (`42% (2h 13m)`), or the time it resets at (`42% (15:40)`, with the weekday when it is not today, `18% (Mon 03:00)`). Screen readers say the reset the same way.
- The hover and the click menu now show both the time left and the time each window resets at, for example `2h 13m · 15:40` and `4d 2h · Mon 03:00`, whatever the status bar shows.

### Changed

- The hover's last line now reads `Last checked: 14:32`, with a colon.

## [0.9.1] - 2026-11-27

### Changed

- With `claudeLimitsMeter.showWeekly` on, the status bar item drops the sparkle in front of the watch and calendar icons and reads `⌚ 42% · 📅 18%`, so it is shorter and less busy. With the setting off, and while there is no reading to show, the item still starts with the sparkle.

## [0.9.0] - 2026-11-25

### Added

- A new setting, `claudeLimitsMeter.showResetTime`, to show how long until each window resets right after its usage in the status bar, for example `42% (2h 13m)`. Turn it on with `claudeLimitsMeter.showWeekly` for the fullest view straight from the status bar: both windows, each with its usage and its reset time. It is off by default, counts down once a minute by itself and takes effect right away.
- Screen readers now read the status bar item as words: the usage of both windows and how long until each resets.

### Changed

- With `claudeLimitsMeter.showWeekly` on, the status bar marks the session with a watch icon and the week with a calendar icon instead of the `5h` and `7d` labels. The hover and the click menu mark their Session and Weekly rows with the same icons, and the menu still says `5h` and `7d` beside them, so you can tell which is which.

## [0.8.2] - 2026-11-23

### Changed

- With no Claude Code login on the machine, the status bar item now reads `no login` next to its icon instead of a dash, so you can tell what it means without hovering.
- When Claude asks for a pause before the first reading, the item shows the clock with `…` instead of a dash, and the click menu says `no reading yet` where it showed a dash before a reading is taken.

## [0.8.1] - 2026-11-23

### Fixed

- With several VS Code windows open on Windows, a request for a fresh reading from `claude-limits --fresh` is now taken by one window only, as on macOS and Linux. Before, two or three windows could each take the same request, so Claude could be asked more than once for it.

## [0.8.0] - 2026-11-18

### Added

- A new **Open Usage in Browser** entry in the menu that opens when you click the status bar item, also available in the Command Palette as `Claude Limits Meter: Open Usage in Browser`. It opens Claude's own usage page (claude.ai/settings/usage) in your browser, where you can see your usage in full. It works from WSL, Remote-SSH and containers too, and nothing from your login or your readings is sent with it.
- The hover over the status bar item now says how long until each window resets, next to its usage (for example `Session · 42% · 2h 13m`). The time counts down by itself, once a minute, without asking Claude again.

### Changed

- The hover lists the session and the week on two aligned rows instead of one line, and links only to Refresh Now and Settings. Open Credentials File is no longer in the hover; it is still in the click menu and the Command Palette.

## [0.7.0] - 2026-11-16

### Added

- Scripts and coding agents can now ask whether there is room left in your limits before they start a long job. Switch on `claudeLimitsMeter.commandLine` in your User settings (it is off by default, and a workspace cannot switch it on) and the extension keeps its last reading in a small folder in your user state folder, with a `claude-limits` command beside it. `claude-limits --fresh 120 --max-5h 90 --max-7d 95` exits with 0 when there is room, 1 when a limit is reached and 2 when it cannot tell. The README lists the folder on each system and every option.
- With `--fresh`, the command asks the extension for a new reading when the last one is too old, and gets one even while VS Code is not focused. A program can make the extension ask Claude at most once a minute, and the command itself never reads your Claude login or uses the network.

## [0.6.1] - 2026-11-12

### Changed

- The yellow of the status bar text at 90% is brighter and easier to read, especially in dark themes. It is your theme's own yellow, so it still follows the theme you use.
- Usage is now checked at most once a minute: `claudeLimitsMeter.pollIntervalSeconds` goes from 60 to 86400 instead of 15 to 86400, and a lower value counts as 60. The default is unchanged, so this only affects you if you had set it lower: Claude's usage endpoint is then asked less often, which should make the rate limit clock rarer.

## [0.6.0] - 2026-11-12

### Added

- The status bar text turns yellow when your 5-hour session or your 7-day week reaches 90%, so you notice a limit coming before you hit it. The week counts even when the bar shows only the session, and the text goes back to normal when the usage falls below 90%.

## [0.5.6] - 2026-11-12

### Fixed

- While Claude is rate limiting the bar, the hover and the menu no longer say "next check in 0m" (or "in now") during the last minute of the wait. They now say that the extension will retry automatically.

## [0.5.5] - 2026-11-12

### Changed

- The Marketplace page is rewritten for people using the extension. It now lists what each status bar state means, the requirements (VS Code 1.125 or later, a Claude account login, a trusted workspace) and every command in a table, and the notes for people building the extension are no longer on it.

## [0.5.4] - 2026-11-12

### Fixed

- With several VS Code windows open, they no longer show different numbers. A window now picks up the newest reading any of them took, and a wait that Claude told one of them to take, as soon as it happens, even while it is not the focused window, instead of keeping an old number until its next check. Following the other windows sends no request.

## [0.5.3] - 2026-11-10

### Changed

- Several VS Code windows on the same machine now ask Claude about as often as one. A window that has just read your usage lets the others show that reading, and a window that Claude told to wait makes the others wait too, so switching windows no longer asks again in the middle of a wait. They share a small file in the extension's storage folder with the last reading, the end of the wait and a one-way fingerprint of your login, never a token. *Refresh Now* still asks for a fresh reading unless another window took one in the last 10 seconds.

### Fixed

- Claude's usage endpoint answers every rate limit (`429`) with `Retry-After: 0`, which was taken as a wait of a few seconds: the bar said "next check in 0m" and asked again every minute, keeping itself rate limited. That is now treated as no hint, so the wait starts at 2 minutes and doubles up to 30.

## [0.5.2] - 2026-11-10

### Changed

- The Marketplace listing has a shorter description, more search keywords (usage limits, session limit, weekly limit, quota) and is listed under the AI category as well as Other.

## [0.5.1] - 2026-11-10

### Changed

- `claudeLimitsMeter.refreshExpiredToken` and `claudeLimitsMeter.clientId` are now read from your User settings only. A value in a workspace's `.vscode/settings.json` is ignored (the Output channel says so), so a repository can no longer switch token renewal on.
- An unexpected error is shown by its type only, for example `Unexpected error (TypeError)`, a network failure with its code (`Network error (ECONNREFUSED)`) and a timeout as `Request timed out`. Text from a library, a token included, can no longer reach the hover, the menu or the Output channel.
- When a renewal rewrites a credentials file that other users could read, the file is made readable by you only (mode 600), and the Output channel says so.
- The extension is declared as not supported in untrusted workspaces, so Restricted Mode now says why it is off.

### Fixed

- A redirect from Anthropic's token endpoint can no longer carry your refresh token to another host. Redirects are refused, for the usage request as well.
- With Claude Code 2.1.319, token renewal presented your login under the wrong OAuth client id, because that version lists a local-development client first. It now uses the production one.
- A renewal no longer overwrites a login that Claude Code or another window saved while it was in flight. Theirs is kept and used.
- An answer from the token endpoint that is not the expected shape, for example `{}`, no longer rewrites your credentials file without an access token. A login whose access token is malformed reads as expired, instead of showing an error that quoted it.
- A refresh token the server refused is not sent again on every check: it waits five minutes, or tries at once when you sign in again.
- After you log out or sign in as another account, the previous account's reading and renewed token are no longer shown or used.
- On macOS, a Keychain that fails to answer (denied, locked, timed out) no longer lets a stale `~/.claude/.credentials.json` be renewed. Only a Keychain that says it holds no login does.
- A very large or non-numeric `claudeLimitsMeter.pollIntervalSeconds` no longer makes the extension check continuously and ignore the rate-limit wait. The setting is now limited to 15 to 86400 seconds, and anything that is not a number means 60.
- A usage answer with neither window in it is now an error, not a reading of 0%.
- The credentials file is rewritten more safely: a file or link planted at a predictable temporary name is no longer written through, and the write is flushed to disk before it replaces your login.
- A check still running when the extension is turned off or reloaded no longer starts the timer again.

## [0.5.0] - 2026-11-09

### Changed

- The extension now needs VS Code 1.125 or newer (it was 1.85). On an older VS Code, either update VS Code or stay on 0.4.0.

## [0.4.0] - 2026-11-09

### Added

- A new setting, `claudeLimitsMeter.showWeekly`, to show the 7-day weekly usage next to the 5-hour session in the status bar (for example `5h 42% · 7d 18%`). It is off by default, so the status bar still shows the 5-hour session alone until you turn it on, and it takes effect right away.
- A **Settings** entry in the click menu and a **Settings** link in the hover open this extension's settings. The same is available from the command palette as *Claude Limits Meter: Open Settings*.
- An icon for the extension, shown on its Marketplace page and in the Extensions view.

## [0.3.1] - 2026-11-09

### Changed

- No change in what the extension does. It now carries hooks for its automated tests; they are switched off in the installed extension, which still contacts only `api.anthropic.com` (and `console.anthropic.com` when token renewal is on).

## [0.3.0] - 2026-11-09

### Added

- A "Last checked" time (for example `14:32`) in the hover and in the click menu, so you can tell how old the numbers are, for instance after a failed check.
- The click menu now explains the state in plain words when there is no Claude Code login, the token has expired, Claude is rate limiting the bar, or a check failed with an error.

### Changed

- Hovering the status bar item now shows a short summary of the 5-hour session and the week. The bars and the time until each limit resets moved to the click menu.

## [0.2.0] - 2026-11-09

### Changed

- The settings and commands now start with `claudeLimitsMeter.` instead of `claudeUsageStatusbar.`, to match the extension's name. The old names are no longer read: if you set `claudeUsageStatusbar.pollIntervalSeconds`, `claudeUsageStatusbar.refreshExpiredToken` or `claudeUsageStatusbar.clientId` in your settings, or bound a key to one of its commands, rename them to `claudeLimitsMeter.*`.
- The commands, the status bar item, the menu and the warnings are labelled "Claude Limits Meter" instead of "Claude Usage".

## [0.1.2] - 2026-11-07

### Fixed

- Clicking Refresh Now several times no longer ends in `HTTP 429` errors: it asks Claude at most once every 10 seconds and shows the reading it already has in between.
- When Claude does rate limit the bar, the item shows a clock with the last reading and the tooltip says when the next check happens. It waits as long as Claude asks (or 2 minutes, doubling up to 30) before trying again, instead of retrying every minute.

## [0.1.1] - 2026-11-07

### Changed

- Renamed to Claude Limits Meter (extension id `albertobaraza.claude-limits-meter`), because the previous name was not available on the Marketplace. Settings and commands are unchanged; if you installed 0.1.0 from the `.vsix`, uninstall it and install the new one.

## [0.1.0] - 2026-11-07

### Added

- Status-bar item showing the 5-hour session usage, with a tooltip and a click menu for the 5-hour and 7-day windows and their reset countdowns.
- Reads the Claude Code login from `~/.claude/.credentials.json` (Linux, WSL, Windows, remote hosts) or from the macOS Keychain.
- Optional, off-by-default renewal of an expired token (`claudeUsageStatusbar.refreshExpiredToken`), never for a login kept in the Keychain.
- Usage is checked every 60 seconds (configurable) and not while the window is unfocused.
