// The VS Code side: a status-bar item, a timer, the commands and the settings. What is shown
// is decided in state.ts / view.ts and the credentials and API in claude.ts, all testable without VS Code.

import { randomBytes } from "node:crypto";
import * as path from "node:path";
import * as vscode from "vscode";
import { chartMessage, chartPage } from "./chart";
import { CREDS_PATH, ClaudeClient, SafeError, clientIdLookup, defaultOptions, testOverrides, testTelemetryUrl } from "./claude";
import { UsageExport, stateDir } from "./export";
import { ISSUES_URL, OPEN_ISSUE, problemReport, reportNotice } from "./report";
import { FileSharedStore, watchFile } from "./shared";
import {
  CHECK_GAP_MS,
  INITIAL_STATE,
  MAX_TIMER_MS,
  check,
  checkAllowedAt,
  firstCheckDelayMs,
  followShared,
  nextPollDelay,
  pollIntervalMs,
  retryAt,
  timerChecks,
  userSetting,
  type State,
} from "./state";
import {
  NOTICE,
  NOTICE_DETAILS,
  NOTICE_TURN_OFF,
  TELEMETRY_URL,
  dueEvent,
  sendEvent,
  telemetryAllowed,
  telemetryWanted,
  type Facts,
} from "./telemetry";
import { homeDir } from "./util";
import { SETTINGS, USAGE_PAGE_URL, devView, menuEntries, noCredentialsFile, statusView, type ResetTimeFormat } from "./view";

const CMD_MENU = `${SETTINGS}.showMenu`;
const CMD_REFRESH = `${SETTINGS}.refresh`;
const CMD_SHOW_CHARTS = `${SETTINGS}.showCharts`;
const CMD_SHOW_CHARTS_IN_PANEL = `${SETTINGS}.showChartsInPanel`;
/** The charts' view, in the panel until the user moves it (to the secondary side bar, say): package.json's `views`. */
const CHARTS_VIEW = `${SETTINGS}.chartsView`;
const CMD_OPEN_USAGE = `${SETTINGS}.openUsage`;
const CMD_OPEN_CREDS = `${SETTINGS}.openCredentials`;
const CMD_OPEN_SETTINGS = `${SETTINGS}.openSettings`;
const CMD_REPORT = `${SETTINGS}.reportProblem`;

/**
 * What `activate()` hands to a test, outside the installed extension only: VS Code has no API to read a status-bar
 * item, and the refresh command refuses to ask the API twice in 10 s, which a test that walks through the states must.
 */
export interface TestApi {
  /** What the status-bar item shows right now. */
  statusBar(): { text: string; tooltip: string; backgroundColor?: string; color?: string };
  /**
   * Waits for a check in flight, then runs a fresh one and returns once its result is on screen. It first forgets what
   * other windows left in the shared file, as if there were none, unless `keepShared` says to take it into account.
   */
  checkNow(options?: { keepShared?: boolean }): Promise<void>;
  /** The file the windows share (see shared.ts), so a test can play another window. */
  sharedFile: string;
  /**
   * Makes the last check look `ms` older than it is. A request from the command line is answered a minute after the last
   * check at the earliest, and a test cannot wait a minute.
   */
  ageLastCheck(ms: number): void;
  /** The page the charts' tab shows, or `undefined` while it is closed. */
  chartsPage(): string | undefined;
  /** The page the charts' view (in the panel) shows, or `undefined` while it is not open. */
  chartsViewPage(): string | undefined;
  /** The last lines written to the Output channel, oldest first: a test run has no channel to read when a step fails. */
  logLines(): string[];
  /** Makes the telemetry notice look `ms` older than it is: nothing is sent for ten minutes after it, and a test cannot wait. */
  ageTelemetryNotice(ms: number): Promise<void>;
}

/** Where the telemetry's two facts are kept, in the extension's own state: when the notice went up, and what was sent today. */
const TELEMETRY_NOTICE_AT = "telemetry.noticeAt";
const TELEMETRY_SENT = "telemetry.sent";

/** How many log lines are kept in memory, for the problem report and, in a test, `TestApi.logLines`. */
const LOG_LINES_KEPT = 500;

export function activate(context: vscode.ExtensionContext): TestApi | undefined {
  // Anything but the installed extension (F5, --extensionDevelopmentPath, the test host) says so on screen.
  const dev = context.extensionMode !== vscode.ExtensionMode.Production;
  const name = dev ? "Claude Limits Meter (dev)" : "Claude Limits Meter";
  const log = vscode.window.createOutputChannel(name);
  const item = vscode.window.createStatusBarItem(`${context.extension.id}.usage`, vscode.StatusBarAlignment.Right, 100);
  item.name = name;
  item.command = CMD_MENU;
  if (dev) item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");

  let state: State = INITIAL_STATE;
  let inFlight: Promise<void> | undefined;
  let lastPollAt = 0;
  let timer: NodeJS.Timeout | undefined;
  /** The tooltip's Markdown as last set, so a redraw that changes nothing leaves an open hover alone. */
  let shownTooltip = "";
  /** Set on deactivation: a check still in flight must not draw, or arm the timer again, after that. */
  let disposed = false;

  const cfg = () => vscode.workspace.getConfiguration(SETTINGS);
  const intervalMs = () => pollIntervalMs(cfg().get<unknown>("pollIntervalSeconds"));
  const logged: string[] = [];
  const logLine = (message: string) => {
    const line = `${new Date().toISOString()} ${message}`;
    log.appendLine(line);
    if (logged.push(line) > LOG_LINES_KEPT) logged.shift();
  };

  // What the other windows of this machine found out, so that all of them together ask the API about as often as one.
  // The extension's storage folder is on the machine that runs the extension, where the login is.
  const sharedFile = path.join(context.globalStorageUri.fsPath, "shared.json");
  const shared = new FileSharedStore(sharedFile);

  // The settings that decide whether the login is rewritten, and under which client id, are the user's alone: a repository's
  // .vscode/settings.json must not be able to switch them on. The value comes from User settings, never the workspace.
  const warnedKeys = new Set<string>();
  const userOnly = <T>(key: string, fallback: T): T => {
    const { value, ignoredWorkspaceValue } = userSetting(cfg().inspect<T>(key), fallback);
    if (ignoredWorkspaceValue && !warnedKeys.has(key)) {
      warnedKeys.add(key);
      logLine(`Ignoring ${SETTINGS}.${key} from the workspace: it can only be set in your User settings`);
    }
    return value;
  };
  /** A user-only switch: only a real `true` turns it on (a hand-edited string "false" does not). */
  const userFlag = (key: string) => userOnly<unknown>(key, false) === true;

  // ── client id (only needed when refreshing an expired token is switched on) ──
  const lookUpClientId = clientIdLookup();
  async function resolveClientId(): Promise<string> {
    const override = userOnly<string>("clientId", "").trim();
    if (override) return override;

    const known = vscode.extensions.getExtension("anthropic.claude-code")?.extensionPath;
    const id = await lookUpClientId(path.dirname(context.extensionPath), known);
    if (!id) {
      throw new SafeError(
        "Claude Code extension not found, so the OAuth client id is unknown. " +
          `Install anthropic.claude-code or set ${SETTINGS}.clientId.`,
      );
    }
    return id;
  }

  let renewalOn = userFlag("refreshExpiredToken");

  // What other programs on this machine may read and ask for (export.ts), when the user switched it on. It makes the extension
  // write outside its own storage folder and take requests from whatever runs as the user, so, like renewal, it is the user's
  // alone to switch on: a workspace's value is ignored.
  const exported = new UsageExport(stateDir());
  /** `undefined` until the setting has been followed once: what an earlier run left is not known to be right. */
  let commandLineOn: boolean | undefined;
  /** Set once switching on has made the folder: from then on every check keeps it (see `UsageExport.hold`). */
  let commandLineHeld = false;
  let stopWatchingRequests: (() => void) | undefined;
  const cliPath = path.join(context.extensionPath, "out", "cli.js");

  const client = new ClaudeClient({
    ...defaultOptions({
      userAgent: `claude-limits-meter/${context.extension.packageJSON.version}`,
      refreshEnabled: () => userFlag("refreshExpiredToken"),
      clientId: resolveClientId,
      onNote: logLine,
      onWarn: (message) => {
        logLine(message);
        void vscode.window.showWarningMessage(`Claude Limits Meter: ${message}`);
      },
    }),
    // Only a test host (`--extensionTestsPath`) may redirect the API to a fake one; see TEST_ENV.
    ...(context.extensionMode === vscode.ExtensionMode.Test ? testOverrides(process.env) : {}),
  });

  // ── rendering ──
  const hoverCommands = { refresh: CMD_REFRESH, openSettings: CMD_OPEN_SETTINGS };
  /** Draws the item (and the charts' tab, if open) from the state; `checking` while a check the user asked for runs. */
  function render(checking = false) {
    void drawCharts();
    const plain = statusView(state, hoverCommands, Date.now(), {
      showWeekly: cfg().get<boolean>("showWeekly", false),
      showResetTime: cfg().get<boolean>("showResetTime", false),
      resetTimeFormat: cfg().get<ResetTimeFormat>("resetTimeFormat", "timeLeft"),
      checking,
    });
    const view = dev ? devView(plain) : plain;
    // Every setter is a message to the window, so only what changed is set: the minute's redraw is mostly a no-op.
    if (item.text !== view.text) item.text = view.text;
    if (!!item.color !== view.warn) item.color = view.warn ? new vscode.ThemeColor("terminal.ansiYellow") : undefined;
    if (item.accessibilityInformation?.label !== view.accessibility) item.accessibilityInformation = { label: view.accessibility };
    if (view.markdown === shownTooltip) return;
    shownTooltip = view.markdown;
    const tooltip = new vscode.MarkdownString(view.markdown, true);
    tooltip.isTrusted = { enabledCommands: Object.values(hoverCommands) };
    item.tooltip = tooltip;
  }

  // ── the charts ──
  /**
   * Where the charts are drawn: the editor tab (Show Usage Charts) and the view in the panel, or wherever the user moved it.
   * Each draws what the checks recorded (history.ts) and never asks for a reading itself.
   */
  interface ChartSurface {
    readonly webview: vscode.Webview;
    readonly visible: () => boolean;
    /** A view's title already says what the page is about. */
    readonly untitled: boolean;
    /** What the page as last set shows, so a redraw that changes nothing does not reload it. */
    shown: string;
  }
  const surfaces = new Set<ChartSurface>();
  let charts: (ChartSurface & { panel: vscode.WebviewPanel }) | undefined;
  let chartsView: ChartSurface | undefined;
  const chartOptions: vscode.WebviewOptions = { enableScripts: false, localResourceRoots: [] };
  const chartsIcon = vscode.Uri.joinPath(context.extensionUri, "images", "charts.svg");

  /**
   * Draws the charts where they are open and visible, from the shared file: on every redraw of the item (each check, each
   * reading another window took, and once a minute for the "now" line). A page is set only when what it shows changed, and
   * each one gets a new nonce for its style block. A hidden one is drawn when it is shown again.
   */
  async function drawCharts() {
    if (disposed || ![...surfaces].some((s) => s.visible())) return;
    const now = Date.now();
    const message = chartMessage(state);
    const record = state.login ? await shared.read(state.login) : undefined;
    if (disposed) return;
    const key = JSON.stringify({ message, history: record?.history, snapshot: state.snapshot, minute: Math.floor(now / 60_000) });
    for (const surface of surfaces) {
      if (!surface.visible() || surface.shown === key) continue;
      surface.shown = key;
      surface.webview.html = chartPage({
        nonce: randomBytes(16).toString("base64"),
        history: record?.history,
        snapshot: state.snapshot,
        message,
        now,
        untitled: surface.untitled,
      });
    }
  }

  /** The charts in an editor tab of their own. */
  function showCharts() {
    if (charts) {
      charts.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(`${SETTINGS}.charts`, "Claude Usage", vscode.ViewColumn.Active, chartOptions);
    panel.iconPath = chartsIcon;
    const surface = { panel, webview: panel.webview, visible: () => panel.visible, untitled: false, shown: "" };
    charts = surface;
    surfaces.add(surface);
    panel.onDidChangeViewState(() => void drawCharts());
    panel.onDidDispose(() => {
      surfaces.delete(surface);
      if (charts === surface) charts = undefined;
    });
    void drawCharts();
  }

  /** The charts' view, which VS Code creates when it is first shown in the panel or a side bar (see `resolveWebviewView`). */
  const chartsViewProvider: vscode.WebviewViewProvider = {
    resolveWebviewView(view) {
      view.webview.options = chartOptions;
      const surface: ChartSurface = { webview: view.webview, visible: () => view.visible, untitled: true, shown: "" };
      chartsView = surface;
      surfaces.add(surface);
      view.onDidChangeVisibility(() => void drawCharts());
      view.onDidDispose(() => {
        surfaces.delete(surface);
        if (chartsView === surface) chartsView = undefined;
      });
      void drawCharts();
    },
  };

  /** Opens the charts' view: in the panel, beside the terminal, unless the user moved it elsewhere. */
  async function showChartsInPanel() {
    await vscode.commands.executeCommand(`${CHARTS_VIEW}.focus`);
  }

  // ── polling ──
  /** The gap (see `CHECK_GAP_MS`) of the check in flight. */
  let inFlightGapMs = 0;
  /**
   * One check, for somebody who wants a reading no older than `gapMs`: one another window took within it is shown instead of
   * asking again. The interval for the timer; less when the user or a program asked for a fresher one. Joins a check in flight
   * that is as strict, and follows one that is not, since that one may settle for an older reading. `afterMs` holds the
   * check back first (see `firstCheckDelayMs`).
   */
  function poll(gapMs = intervalMs(), afterMs = 0): Promise<void> {
    if (inFlight) return gapMs < inFlightGapMs ? inFlight.then(() => poll(gapMs)) : inFlight;
    inFlightGapMs = gapMs;
    inFlight = (async () => {
      if (afterMs > 0) await new Promise((resolve) => setTimeout(resolve, afterMs));
      if (disposed) return;
      state = await check(client, state, logLine, Date.now, { store: shared, reuseWithinMs: gapMs, intervalMs: intervalMs() });
      lastPollAt = Date.now(); // the end, not the start: see `checkAllowedAt`
      if (disposed) return;
      render();
      void sendTelemetry(); // not waited for: an endpoint that is slow or down holds nothing back
      if (commandLineHeld) {
        const { restored, newFolder } = await exported.hold(cliPath);
        // Something removed what this window keeps there (a version before the marks, or a window that raced this one at
        // start), or the mark could not be written when the setting was switched on.
        if (restored) logLine(`Command line: ${exported.dir} was not as this window left it, put back`);
        if (newFolder) watchRequests(); // the watch was on the folder that is gone
      }
      if (commandLineOn) await publishUsage();
    })().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  }

  /** Makes the usage file say what this window shows (see `UsageExport.publish`), and says so in the log when it could not. */
  async function publishUsage() {
    if (!(await exported.publish(state))) logLine(`Command line: could not write ${exported.usageFile}, which keeps the reading before`);
  }

  /** How long until a check that keeps `gapMs` after the last one may reach the API; 0 or less when it may now. */
  const waitBefore = (gapMs: number) => checkAllowedAt(state, lastPollAt, gapMs) - Date.now();

  /**
   * Another window wrote the shared file: show what it found out, with no request of our own. This is what keeps a window that
   * is not focused (and so does not check) in step with the others. A check in flight reads the file itself and decides.
   */
  async function followOtherWindows() {
    if (disposed || inFlight) return;
    const before = state;
    const next = await followShared(client, before, shared, Date.now, logLine);
    if (!next || disposed || inFlight || state !== before) return;
    state = next;
    render();
    if (retryAt(next) !== retryAt(before)) schedule(); // a wait begins or ends: the timer has to know
  }

  function schedule() {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (disposed) return;
      // Nobody is looking at an unfocused window, so it does not check unless the user asked for it.
      if (timerChecks(vscode.window.state.focused, cfg().get<unknown>("checkWhenUnfocused"))) await poll();
      schedule();
    }, nextPollDelay(state, intervalMs())); // longer than the interval while Claude is rate limiting us
  }

  async function refreshNow() {
    // Clicking Refresh over and over must not hammer the API (it answers 429): within the minimum gap, or
    // while rate limited, show what we have and say when the next real check can happen.
    const waitMs = waitBefore(CHECK_GAP_MS.refresh);
    if (waitMs > 0) {
      logLine(`Refresh skipped: the next request may be sent in ${Math.ceil(waitMs / 1000)}s`);
      vscode.window.setStatusBarMessage(`Claude Limits Meter: next check in ${Math.ceil(waitMs / 1000)}s`, 3000);
      render();
      return;
    }
    render(true); // the same text behind a spinning mark until the check is done
    await poll(CHECK_GAP_MS.refresh);
    schedule();
  }

  // ── the command line ──
  /**
   * Watches the folder for a program's request. Once the watch is in place it looks for one: a request left before then
   * (while no window was watching, or while this one was moving its watch to a folder made again) raises no event.
   */
  function watchRequests() {
    stopWatchingRequests?.();
    stopWatchingRequests = watchFile(exported.requestFile, () => void answerRequest(), undefined, () => void answerRequest());
  }

  /** Looks again at a request this window left because it came too soon after its last check (see `answerRequest`). */
  let requestRetry: NodeJS.Timeout | undefined;
  /**
   * A program left a request for a fresh reading (see cli.ts). Every window sees it, the one that takes it answers, and
   * focus does not matter: the program asking is usually at work while nobody looks at VS Code. What comes of the check
   * is written to the usage file by `poll`, which is where the program is looking.
   */
  async function answerRequest() {
    clearTimeout(requestRetry);
    if (disposed || !commandLineOn) return;
    // Decided before taking the request: one this window may not answer stays there for another window that may.
    const waitMs = waitBefore(CHECK_GAP_MS.request);
    if (waitMs > 0 && !inFlight) {
      if (!(await exported.pending())) return; // nothing was asked: an event for a request another window took
      logLine(`Command-line request left for another window: this one may ask again in ${Math.ceil(waitMs / 1000)}s`);
      // If no other window takes it, this one does once it may: the program may well still be waiting, and nothing else
      // would tell this window to look again (the file does not change). A request that is gone by then takes nothing.
      requestRetry = setTimeout(() => void answerRequest(), Math.min(waitMs, MAX_TIMER_MS));
      return;
    }
    if (!(await exported.claimRequest())) return;
    logLine("Command-line request: checking");
    await poll(CHECK_GAP_MS.request);
    schedule();
  }

  /**
   * Follows the `commandLine` setting: the folder, its launcher and the watch for requests exist only while it is on. One
   * change at a time, so a quick on-then-off cannot have the "on" half finish after the "off" half removed the folder.
   */
  let commandLineChange = Promise.resolve();
  const applyCommandLine = () => (commandLineChange = commandLineChange.then(followCommandLineSetting));
  async function followCommandLineSetting() {
    const on = userFlag("commandLine");
    if (on === commandLineOn || disposed) return;
    const first = commandLineOn === undefined;
    commandLineOn = on;
    if (!on) {
      commandLineHeld = false;
      stopWatchingRequests?.();
      stopWatchingRequests = undefined;
      clearTimeout(requestRetry);
      // At the start there is a folder only if the setting is on elsewhere (a window of another profile, with settings of
      // its own), or was switched off while VS Code was closed: then it is an earlier run's, with a reading nobody keeps
      // up to date and a launcher that still runs. `letGo` tells the two apart.
      if (first && !(await exported.present())) return;
      const removed = await exported.letGo();
      logLine(
        removed
          ? `Command line switched off: ${exported.dir} removed`
          : `Command line switched off here: ${exported.dir} kept for another VS Code window that has it on`,
      );
      return;
    }
    const installed = await exported.installLauncher(cliPath);
    await exported.hold(cliPath);
    commandLineHeld = true;
    logLine(installed ? `Command line switched on: ${exported.launcherFile}` : `Could not write ${exported.launcherFile}`);
    watchRequests();
    await inFlight; // a check that began before the setting was on has not written its reading
    if (commandLineOn && !disposed) await publishUsage();
  }

  // ── telemetry (telemetry.ts) ──
  // The installed extension sends to its one fixed address, a test host to its fake on the loopback (see TEST_ENV), and a
  // development build to nobody.
  const telemetryUrl =
    context.extensionMode === vscode.ExtensionMode.Production
      ? TELEMETRY_URL
      : context.extensionMode === vscode.ExtensionMode.Test
        ? testTelemetryUrl(process.env)
        : "";
  // The user's own switch, like the other settings that decide what leaves or changes this machine: a workspace's is ignored.
  const telemetry = () => ({ url: telemetryUrl, vscodeTelemetry: vscode.env.isTelemetryEnabled, setting: userOnly<unknown>("telemetry", true) });

  /** Every setting the manifest declares, by its short name, as VS Code gives it now. */
  function settingsNow(): Record<string, unknown> {
    const sections: { properties?: Record<string, unknown> }[] = context.extension.packageJSON.contributes?.configuration ?? [];
    const keys = sections.flatMap((section) => Object.keys(section.properties ?? {})).map((key) => key.slice(SETTINGS.length + 1));
    return Object.fromEntries(keys.map((key) => [key, cfg().get<unknown>(key)]));
  }

  /** What the problem report and a telemetry event are both made from. */
  const facts = (): Facts => ({
    extension: String(context.extension.packageJSON.version),
    vscode: vscode.version,
    platform: process.platform,
    arch: process.arch,
    remote: vscode.env.remoteName,
    login: client.loginSeen,
    state,
    settings: settingsNow(),
  });

  /** Says once, before anything is sent, that something will be, with the way to switch it off. */
  function showTelemetryNotice() {
    if (!telemetryWanted(telemetry()) || context.globalState.get(TELEMETRY_NOTICE_AT) !== undefined) return;
    void context.globalState.update(TELEMETRY_NOTICE_AT, Date.now());
    void vscode.window.showInformationMessage(NOTICE, NOTICE_TURN_OFF, NOTICE_DETAILS).then((picked) => {
      if (picked === NOTICE_TURN_OFF) return cfg().update("telemetry", false, vscode.ConfigurationTarget.Global);
      if (picked === NOTICE_DETAILS) return vscode.commands.executeCommand("workbench.action.openSettings", `@id:${SETTINGS}.telemetry`);
      return undefined;
    });
  }

  /** After a check: the day's event, or a failure not told yet, if one is due and sending is allowed. What went is in the log. */
  async function sendTelemetry() {
    if (!telemetryAllowed({ ...telemetry(), noticeAt: context.globalState.get(TELEMETRY_NOTICE_AT), now: Date.now() })) return;
    const due = dueEvent(facts(), context.globalState.get(TELEMETRY_SENT), Date.now());
    if (!due) return;
    await context.globalState.update(TELEMETRY_SENT, due.sent); // first: an event is not sent twice, and never tried again
    const taken = await sendEvent(telemetryUrl, due.event);
    logLine(`Telemetry ${taken ? "sent" : "not taken by the endpoint"}: ${JSON.stringify(due.event)}`);
  }

  // ── commands ──
  /**
   * Claude's own usage page, in the user's browser. `openExternal` hands it to the machine the window is shown on, so it also
   * works from WSL, Remote-SSH and a container, where this extension runs but there is no browser.
   */
  async function openUsage() {
    const opened = await vscode.env.openExternal(vscode.Uri.parse(USAGE_PAGE_URL));
    if (!opened) logLine(`Could not open ${USAGE_PAGE_URL} in a browser`);
  }

  async function openCredentials() {
    try {
      await vscode.window.showTextDocument(vscode.Uri.file(CREDS_PATH));
    } catch {
      vscode.window.showErrorMessage(noCredentialsFile(CREDS_PATH, process.platform));
    }
  }

  /** The Settings editor, filtered to this extension's settings. */
  async function openSettings() {
    await vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${context.extension.id}`);
  }

  /**
   * What somebody with a problem can send us: shown first, so that it is read, then copied. Sending it is theirs to do,
   * by pasting it into an issue: the extension only hands the fixed `ISSUES_URL` to the browser, and only when asked.
   */
  async function reportProblem() {
    const text = problemReport({ ...facts(), log: logged, home: homeDir(), now: Date.now() });
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "markdown", content: text }));
    const copied = await vscode.env.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
    // Not awaited: the notice stays until it is answered or dismissed, and the command is done once the report is on screen.
    void vscode.window.showInformationMessage(reportNotice(copied), OPEN_ISSUE).then(async (picked) => {
      if (picked && !(await vscode.env.openExternal(vscode.Uri.parse(ISSUES_URL)))) logLine(`Could not open ${ISSUES_URL} in a browser`);
    });
  }

  async function showMenu() {
    const actions = { refresh: refreshNow, showCharts, openUsage, openCredentials, openSettings, reportProblem };
    type Item = vscode.QuickPickItem & { run?: () => unknown };
    const items: Item[] = menuEntries(state).map((e) => ({
      label: e.label,
      description: e.description,
      detail: e.detail,
      kind: e.separator ? vscode.QuickPickItemKind.Separator : vscode.QuickPickItemKind.Default,
      run: e.action && actions[e.action],
    }));
    const picked = await vscode.window.showQuickPick(items, { title: name, placeHolder: "Claude usage" });
    await picked?.run?.();
  }

  const stopWatching = watchFile(sharedFile, () => void followOtherWindows());
  // The hover counts down to each reset, so it is drawn again every minute: with the window unfocused, or while Claude is rate
  // limiting us, no check may come for a long time, and the minutes it shows would only be right at the last one.
  const clock = setInterval(() => render(), 60_000);

  context.subscriptions.push(
    log,
    item,
    {
      dispose: () => {
        disposed = true;
        clearTimeout(timer);
        clearTimeout(requestRetry);
        clearInterval(clock);
        stopWatching();
        stopWatchingRequests?.();
        if (commandLineHeld) void exported.release(); // best effort: a mark left by a process that is gone counts for nothing
        charts?.panel.dispose();
      },
    },
    vscode.commands.registerCommand(CMD_MENU, showMenu),
    vscode.commands.registerCommand(CMD_REFRESH, refreshNow),
    vscode.commands.registerCommand(CMD_SHOW_CHARTS, showCharts),
    vscode.commands.registerCommand(CMD_SHOW_CHARTS_IN_PANEL, showChartsInPanel),
    vscode.window.registerWebviewViewProvider(CHARTS_VIEW, chartsViewProvider),
    vscode.commands.registerCommand(CMD_OPEN_USAGE, openUsage),
    vscode.commands.registerCommand(CMD_OPEN_CREDS, openCredentials),
    vscode.commands.registerCommand(CMD_OPEN_SETTINGS, openSettings),
    vscode.commands.registerCommand(CMD_REPORT, reportProblem),
    vscode.window.onDidChangeWindowState((s) => {
      // catch up right away when the window comes back after skipped polls
      if (s.focused && waitBefore(intervalMs()) <= 0) void poll().then(schedule);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${SETTINGS}.pollIntervalSeconds`)) schedule();
      if (["showWeekly", "showResetTime", "resetTimeFormat"].some((k) => e.affectsConfiguration(`${SETTINGS}.${k}`))) render();
      if (e.affectsConfiguration(`${SETTINGS}.commandLine`)) void applyCommandLine();
      if (e.affectsConfiguration(`${SETTINGS}.telemetry`)) showTelemetryNotice();
      if (e.affectsConfiguration(`${SETTINGS}.refreshExpiredToken`)) {
        // Only the user's own value counts (see userOnly): a repository rewriting its settings file is not a reason to check.
        const on = userFlag("refreshExpiredToken");
        if (on !== renewalOn) {
          renewalOn = on;
          void refreshNow();
        }
      }
    }),
    vscode.env.onDidChangeTelemetryEnabled(() => showTelemetryNotice()),
  );

  render();
  item.show();
  showTelemetryNotice();
  void poll(intervalMs(), firstCheckDelayMs(vscode.window.state.focused)).then(schedule);
  void applyCommandLine();

  if (!dev) return undefined;
  return {
    statusBar: () => ({
      text: item.text,
      tooltip: typeof item.tooltip === "string" ? item.tooltip : (item.tooltip?.value ?? ""),
      // `id` is on every ThemeColor at runtime but missing from @types/vscode.
      backgroundColor: (item.backgroundColor as { id?: string } | undefined)?.id,
      color: (item.color as { id?: string } | undefined)?.id,
    }),
    checkNow: async (options) => {
      await inFlight;
      if (!options?.keepShared) await shared.clear();
      await poll();
    },
    sharedFile,
    ageLastCheck: (ms) => {
      lastPollAt -= ms;
    },
    chartsPage: () => charts?.webview.html,
    chartsViewPage: () => chartsView?.webview.html,
    logLines: () => [...logged],
    ageTelemetryNotice: async (ms) => {
      await context.globalState.update(TELEMETRY_NOTICE_AT, context.globalState.get<number>(TELEMETRY_NOTICE_AT, Date.now()) - ms);
    },
  };
}

export function deactivate() {}
