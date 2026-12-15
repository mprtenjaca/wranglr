import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, shell } from 'electron';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { APP_NAME, PROJECT_COLORS } from '../shared/brand';
import { NO_PROJECT, type ActionResult, type AppState, type BackgroundWork, type ClaudeConversation, type Project, type NewSession, type Routine, type RoutineRun, type Secrets, type Session, type Settings } from '../shared/types';
import { interruptedAt, listConversations, recentToolCalls, searchConversations } from './conversations';
import { createWorktree, gitDiff, gitHead, gitInfo, gitLog, gitShow, gitWhere } from './git';
import { startHookServer, writeHookSettings, type HookEvent, type HookServer } from './hooks';
import { listSkills } from './skills';
import { Store } from './store';
import { childEnv, psQuote, shellQuote, Terminals, writeShellIntegration } from './terminals';
import { Work } from './work';
import { draftPipeline, PlanRunner } from './plans';
import { type NewPlan, type Plan } from '../shared/types';
import { defaultPipelines } from './store';

app.setName(APP_NAME);
if (process.env.RP_USER_DATA) app.setPath('userData', process.env.RP_USER_DATA);

// One instance per state folder: a second one would bring every terminal back a second time and
// write the same state file. Opening the app again shows the window of the one that runs.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  const [existing] = BrowserWindow.getAllWindows();
  if (!existing) return;
  if (existing.isMinimized()) existing.restore();
  existing.show();
  existing.focus();
});

/** End-to-end tests drive a window that is never shown, so it cannot get in the user's way. */
const HIDDEN = !!process.env.RP_HIDDEN;
/** Windows: the title bar buttons sit on the toolbar (58 px), in the toolbar's colours per theme. */
const WIN_TITLE_BAR = {
  dark: { color: '#0e0e0e', symbolColor: '#e8e8e8', height: 57 },
  light: { color: '#f4f4f2', symbolColor: '#1a1a1a', height: 57 },
};
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 32;
/** Pause between terminals coming back at start, so they do not all start in the same second. */
const RESUME_SPACING_MS = 400;
/** How often routines are checked against the clock and the VPN. */
const SCHEDULER_MS = 30_000;
/** A timed routine started this late after its time is reported as caught up, not on time. */
const ON_TIME_WINDOW_MS = 5 * 60_000;
/** How often tickets and pull requests are loaded again, and how old they may be when the window comes to the front. */
const WORK_EVERY_MS = 5 * 60_000;
const WORK_ON_FOCUS_MS = 2 * 60_000;
/** How often the branch of every session's folder is read. */
const GIT_HEAD_MS = 10_000;
/** The Notifications pane of System Settings, scrolled to this app. */
const NOTIFICATION_SETTINGS = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=dev.local.wranglr';

let win: BrowserWindow | null = null;
let hooks: HookServer | null = null;
let vpn: boolean | null = null;
/** Set once the app is closing: the terminals it then ends must not be recorded as "Claude left". */
let quitting = false;
const store = new Store(path.join(app.getPath('userData'), 'state.json'));
const hookSettingsFile = path.join(app.getPath('userData'), 'session-hooks.json');
/** Sessions with finished work the user has not looked at. */
const unseen = new Set<string>();
/** Steps of a routine still to send, per session. */
const queues = new Map<string, string[]>();
/** Sessions that came back at start and have not been opened since. */
const restored = new Set<string>();
/** What each session's Claude left running in the background, as its last Stop hook listed it. */
const background = new Map<string, BackgroundWork>();
/** The branch of each session's folder, read on a timer. */
const heads = new Map<string, { branch: string; worktree: boolean; workBranch: string }>();
/** Which connectors the last work state had set up: Settings' token sources are read again when it changes. */
let workConnected = '';
const work = new Work(path.join(app.getPath('userData'), 'secrets.json'), () => store.get().settings, () => {
  const w = work.get();
  const connected = `${w.jira.configured}/${w.bitbucket.configured}`;
  if (connected !== workConnected) {
    workConnected = connected;
    void readTokens();
  }
  pushState();
  updateBadge();
});
const plans = new PlanRunner({
  get: (id) => store.get().plans.find((p) => p.id === id),
  update: (id, change) => {
    store.update((d) => {
      const plan = d.plans.find((p) => p.id === id);
      if (plan) change(plan);
    });
    pushState();
  },
  onFinish: (plan: Plan) => {
    if (plan.status === 'stopped') return;
    const what = `${plan.pipelineName}: ${plan.ticket || plan.input}`.slice(0, 90);
    signal(plan.status === 'done' ? 'done' : 'needs');
    notify(plan.status === 'done' ? `Done · ${what}` : `Failed · ${what}`, plan.status === 'done' ? plan.summary || 'The overview is ready.' : plan.error);
  },
  extraTools: () => store.get().settings.planTools.map((t) => t.trim()).filter(Boolean),
});
let tokens: AppState['tokens'] = { jira: '', bitbucket: '' };
async function readTokens(): Promise<void> {
  tokens = await work.tokens();
  pushState();
}

/** Sends to the window if there is one to send to. A window that is closing must not make a terminal's output throw. */
function send(channel: string, ...args: unknown[]): void {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  try {
    win.webContents.send(channel, ...args);
  } catch {
    // the window went away between the check and the call
  }
}

/** Sound and Dock for something that wants attention; the banner is notify(). */
function signal(kind: 'done' | 'needs', force = false): void {
  if (process.env.RP_DEBUG) console.log(`[chime] ${kind}`);
  if (force || store.get().settings.sound) send('chime', kind);
  if (!HIDDEN && win && !win.isFocused()) app.dock?.bounce(kind === 'needs' ? 'critical' : 'informational');
  // Windows has no Dock: the taskbar button flashes until the window is used.
  if (process.platform === 'win32' && !HIDDEN && win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
}

/** Windows: a small round count drawn for the taskbar button (the Dock badge's stand-in). */
function overlayBadge(count: number): Electron.NativeImage {
  const size = 16;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
      const alpha = Math.max(0, Math.min(1, size / 2 - d));
      const i = (y * size + x) * 4;
      // BGRA: the app's amber, so it reads as "needs you" on light and dark taskbars.
      pixels[i] = 0x2a;
      pixels[i + 1] = 0x9e;
      pixels[i + 2] = 0xf5;
      pixels[i + 3] = Math.round(alpha * 255);
    }
  }
  // A white pip per waiting session, up to three, reads at 16 px better than a drawn digit.
  const pips = Math.min(count, 3);
  for (let p = 0; p < pips; p++) {
    const cx = size / 2 + (p - (pips - 1) / 2) * 4;
    for (let y = 6; y < 10; y++) {
      for (let x = Math.round(cx - 1); x <= Math.round(cx); x++) {
        const i = (y * size + x) * 4;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = 0xff;
        pixels[i + 3] = 0xff;
      }
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size });
}

let pushTimer: NodeJS.Timeout | null = null;
function pushState(): void {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    send('state', view());
    updateBadge();
  }, 60);
}

function updateBadge(): void {
  const waiting = store.get().sessions.filter((s) => unseen.has(s.id) || terminals.status(s.id) === 'blocked').length;
  app.dock?.setBadge(waiting ? String(waiting) : '');
  if (process.platform === 'win32' && win && !win.isDestroyed() && lastOverlay !== waiting) {
    lastOverlay = waiting;
    win.setOverlayIcon(waiting ? overlayBadge(waiting) : null, waiting ? `${waiting} session${waiting === 1 ? '' : 's'} waiting for you` : '');
  }
}
let lastOverlay = -1;

const terminals = new Terminals(
  (id, data) => {
    if (process.env.RP_DEBUG) fs.appendFileSync(path.join(app.getPath('userData'), `debug-${id}.log`), data);
    send('data', id, data);
  },
  pushState,
  (id) => {
    if (process.env.RP_DEBUG) console.log(`[exit] ${id}`);
    background.delete(id);
    if (!quitting) patchSession(id, { claudeActive: false });
  },
  (id) => {
    // Claude shows it waits (✳) while the session still counts as working: a turn's Stop hook
    // follows within moments, but an interrupted turn (Esc) sends none. Give the hook its time,
    // then take the title's word, unless a new message was sent meanwhile.
    const seen = Date.now();
    setTimeout(() => {
      if (quitting || terminals.getHook(id) !== 'working' || !terminals.isWaiting(id)) return;
      if ((promptedAt.get(id) ?? 0) >= seen) return;
      endInterrupted(id, 'the title');
    }, WAITING_GRACE_MS);
  },
);

/** How long a Stop hook may take after Claude's title shows it waiting. */
const WAITING_GRACE_MS = 1500;
/** When each session's last message was sent (its UserPromptSubmit hook). */
const promptedAt = new Map<string, number>();

/** A turn the user interrupted is over: Claude waits, without a "done" notification. */
function endInterrupted(id: string, how: string): void {
  if (process.env.RP_DEBUG) console.log(`[hook] ${id} idle from ${how} (no Stop hook)`);
  terminals.setHook(id, 'idle');
  void endTurn(id);
  pushState();
}

/**
 * Esc on a permission request leaves the title spinning and sends no hook, so a session would stay
 * "needs you". The transcript says it: its last entry is the interrupt, newer than the last message.
 */
function checkInterrupts(): void {
  for (const session of store.get().sessions) {
    const hook = terminals.getHook(session.id);
    if (hook !== 'working' && hook !== 'blocked') continue;
    // "Working" while Claude's title has said it waits (✳) for a while, with no tool call since:
    // nothing runs, whatever made it count as working (an interrupt, a turn that never started).
    if (hook === 'working' && terminals.isWaiting(session.id) && Date.now() - (hookAt.get(session.id) ?? 0) > STALE_WORKING_MS) {
      endInterrupted(session.id, 'a waiting title');
      continue;
    }
    if (!session.claudeSessionId) continue;
    const at = interruptedAt(session.claudeSessionId);
    if (at && at >= (promptedAt.get(session.id) ?? 0)) endInterrupted(session.id, 'the transcript');
  }
}
const INTERRUPT_CHECK_MS = 2000;
/** How long "working" may stand against a waiting title before it counts as stale. */
const STALE_WORKING_MS = 5000;
/** When each session last sent a message or ran a tool (UserPromptSubmit or PostToolUse). */
const hookAt = new Map<string, number>();

function findSession(id: string): Session | undefined {
  return store.get().sessions.find((s) => s.id === id);
}

/** Stores the fields that differ; does nothing when none does. */
function patchSession(id: string, change: Partial<Session>): void {
  const session = findSession(id);
  if (!session) return;
  const keys = (Object.keys(change) as (keyof Session)[]).filter((k) => session[k] !== change[k]);
  if (!keys.length) return;
  store.update((d) => {
    const s = d.sessions.find((x) => x.id === id);
    if (s) Object.assign(s, change);
  });
  pushState();
}

function displayTitle(session: Session): string {
  const live = terminals.getHook(session.id) ? terminals.title(session.id) : '';
  return session.title || live || session.autoTitle || path.basename(session.cwd) || 'Terminal';
}

function label(session: Session): string {
  const title = displayTitle(session);
  return session.ticket ? `${session.ticket} · ${title}` : title;
}

function view(): AppState {
  const data = store.get();
  return {
    projects: data.projects,
    sessions: data.sessions.map((s) => ({
      ...s,
      status: terminals.status(s.id),
      displayTitle: displayTitle(s),
      unseen: unseen.has(s.id),
      restored: restored.has(s.id),
      queued: queues.get(s.id)?.length ?? 0,
      gitBranch: heads.get(s.id)?.branch ?? '',
      gitWorktree: heads.get(s.id)?.worktree ?? false,
      workBranch: s.workPath ? heads.get(s.id)?.workBranch ?? '' : '',
      background: background.get(s.id) ?? null,
    })),
    selectedSessionId: data.selectedSessionId,
    openProjectIds: data.openProjectIds,
    settings: data.settings,
    runs: data.runs.slice(-60),
    vpn,
    work: work.get(),
    plans: data.plans,
    updateReady,
    tokens,
  };
}

/**
 * `npm run install-app` copies a new build over the running app. The bundle's app.asar then has
 * another modification time than at start, and the window offers a restart.
 */
let updateReady = false;
function watchForUpdate(): void {
  if (!app.isPackaged) return;
  const file = app.getAppPath();
  const stamp = () => {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return 0; // between the old bundle's removal and the new one's copy
    }
  };
  const started = stamp();
  const timer = setInterval(() => {
    const now = stamp();
    if (now && now !== started) {
      updateReady = true;
      clearInterval(timer);
      pushState();
    }
  }, 20_000);
}

/** Reads the branch of every session's folder; the window hears only of a change. */
async function readHeads(): Promise<void> {
  const sessions = store.get().sessions;
  let changed = false;
  await Promise.all(
    sessions.map(async (s) => {
      const head = await gitHead(s.cwd);
      // A worktree that was removed is no longer where the session works.
      if (s.workPath && !fs.existsSync(s.workPath)) patchSession(s.id, { workPath: '' });
      const workBranch = s.workPath && fs.existsSync(s.workPath) ? (await gitHead(s.workPath)).branch : '';
      const old = heads.get(s.id);
      if (!old || old.branch !== head.branch || old.worktree !== head.worktree || old.workBranch !== workBranch) {
        heads.set(s.id, { ...head, workBranch });
        changed = true;
      }
    }),
  );
  for (const id of heads.keys()) if (!sessions.some((s) => s.id === id)) heads.delete(id);
  if (changed) pushState();
}

/** What the window shows: 'session', 'today', 'routines' or 'conversations'. */
let currentView = 'today';

/** The user has this very session on screen. */
function isLooking(id: string): boolean {
  return !!win && win.isFocused() && currentView === 'session' && store.get().selectedSessionId === id;
}

/**
 * The work still running from a Stop hook's `background_tasks`: subagents apart from shell
 * commands and monitors. Null when nothing runs (also for a Claude Code that sends no such list).
 */
function backgroundWork(tasks: unknown): BackgroundWork | null {
  if (!Array.isArray(tasks)) return null;
  const agents: string[] = [];
  const others: string[] = [];
  for (const t of tasks as { type?: string; status?: string; description?: string; agent_type?: string }[]) {
    if (!t || (t.status && t.status !== 'running')) continue;
    const what = t.description || t.agent_type || t.type || 'task';
    (t.type === 'subagent' ? agents : others).push(what);
  }
  return agents.length || others.length ? { agents, otherTasks: others } : null;
}

/**
 * A finished turn needs no attention call when its session is on screen, or when Today is: there
 * it simply moves to Recent.
 */
function seesFinish(id: string): boolean {
  return isLooking(id) || (!!win && win.isFocused() && currentView === 'today');
}

function notify(title: string, body: string, sessionId?: string, url?: string): void {
  if (process.env.RP_DEBUG) console.log(`[notify] ${title} | ${body}`);
  if (HIDDEN || !store.get().settings.notifications || !Notification.isSupported()) return;
  // One sound, not two: with the app's own sound on, the banner stays silent.
  const n = new Notification({ title, body, silent: store.get().settings.sound });
  n.on('click', () => {
    if (url) {
      void shell.openExternal(url);
      return;
    }
    if (!win) createWindow();
    win?.show();
    win?.focus();
    if (sessionId) {
      send('focusSession', sessionId);
      selectSession(sessionId);
    }
  });
  n.show();
}

// ---- Claude in a terminal -------------------------------------------------------------------

/** `claude` with the session hooks, as a shell command. `command` skips the wrapper the shell integration defines. */
function claudeCommand(args: string[]): string {
  if (process.platform === 'win32') {
    // PowerShell: the program itself, past the `claude` function the integration defines.
    const exe = '(Get-Command claude -CommandType Application,ExternalScript | Select-Object -First 1).Source';
    return ['&', exe, '--settings', psQuote(hookSettingsFile), ...args.map(psQuote)].join(' ');
  }
  return ['command', 'claude', '--settings', shellQuote(hookSettingsFile), ...args.map(shellQuote)].join(' ');
}

/** What a terminal runs when it comes back: the Claude that was in it, or nothing. */
function autorunFor(session: Session): string {
  if (!session.claudeActive) return '';
  if (session.hasConversation && session.claudeSessionId) return claudeCommand(['--resume', session.claudeSessionId]);
  return claudeCommand([]);
}

function startSession(session: Session, autorun = autorunFor(session), cols = DEFAULT_COLS, rows = DEFAULT_ROWS): void {
  if (!fs.existsSync(session.cwd)) return;
  const env: Record<string, string> = {};
  if (hooks) {
    env.RP_HOOK_URL = `${hooks.base}/${session.id}`;
    env.RP_HOOK_SETTINGS = hookSettingsFile;
  }
  terminals.start(session.id, session.cwd, autorun, cols, rows, env);
}

function onHook(sessionId: string, event: HookEvent, body: string): void {
  if (quitting) return;
  const session = findSession(sessionId);
  if (!session) return;
  let data: { session_id?: string; source?: string; reason?: string; message?: string; background_tasks?: unknown } = {};
  try {
    data = JSON.parse(body);
  } catch {
    // an empty or cut body: the event itself still counts
  }
  if (process.env.RP_DEBUG) console.log(`[hook] ${sessionId} ${event}${data.source ? ` source=${data.source}` : ''}${data.reason ? ` reason=${data.reason}` : ''}`);

  // The conversation in the terminal: a Claude typed by hand, /clear and /resume all show up here.
  const change: Partial<Session> = {};
  if (data.session_id && data.session_id !== session.claudeSessionId) {
    change.claudeSessionId = data.session_id;
    change.hasConversation = data.source === 'resume';
    change.autoTitle = '';
  }

  if (event === 'start') {
    // A new or resumed conversation: whatever the last one left running is not this one's. After
    // /compact it is the same conversation, and its subagents still run.
    if (data.source !== 'compact') background.delete(sessionId);
    change.claudeActive = true;
    if (data.source === 'resume') change.hasConversation = true;
    patchSession(sessionId, change);
    if (!terminals.getHook(sessionId)) terminals.setHook(sessionId, 'idle');
    return;
  }
  if (event === 'end') {
    patchSession(sessionId, change);
    if (data.reason === 'clear') return; // /clear ends one conversation and starts the next in the same Claude
    patchSession(sessionId, { claudeActive: false });
    terminals.setHook(sessionId, null);
    background.delete(sessionId);
    queues.delete(sessionId);
    turnCalls.delete(sessionId);
    return;
  }

  change.claudeActive = true;
  if (event === 'prompt') change.hasConversation = true;
  patchSession(sessionId, change);

  if (event === 'prompt') {
    terminals.setHook(sessionId, 'working');
    promptedAt.set(sessionId, Date.now());
    hookAt.set(sessionId, Date.now());
    turnCalls.set(sessionId, []);
    return;
  }
  if (event === 'tool') {
    // A tool counts only inside a turn: at start Claude Code also runs tools for the user's own
    // startup hooks, and those must not make a waiting session look busy.
    const current = terminals.getHook(sessionId);
    if (current === 'working' || current === 'blocked') terminals.setHook(sessionId, 'working');
    hookAt.set(sessionId, Date.now());
    const check = followWorktree(sessionId, data as ToolHook);
    turnCalls.get(sessionId)?.push(check);
    return;
  }
  if (event === 'notify') {
    if (/permission/i.test(data.message ?? '')) {
      terminals.setHook(sessionId, 'blocked');
      if (!isLooking(sessionId)) {
        signal('needs');
        notify(`Needs you: ${label(session)}`, data.message ?? '', sessionId);
      }
    }
    return;
  }
  // stop: the turn is over.
  terminals.setHook(sessionId, 'idle');
  void endTurn(sessionId);
  const left = backgroundWork(data.background_tasks);
  if (left) background.set(sessionId, left);
  else background.delete(sessionId);
  const queue = queues.get(sessionId);
  if (queue && queue.length) {
    const next = queue.shift()!;
    if (!queue.length) queues.delete(sessionId);
    setTimeout(() => terminals.write(sessionId, `${next}\r`), 700);
    pushState();
    return;
  }
  if (left?.agents.length) {
    // Subagents still run: Claude takes another turn when each reports back, so "done" waits for
    // the turn that ends with none left.
    pushState();
    return;
  }
  if (!seesFinish(sessionId)) {
    unseen.add(sessionId);
    signal('done');
    notify(`Done: ${label(session)}`, session.routineId ? 'The routine has finished.' : 'Claude has finished and is waiting for your next message.', sessionId);
  } else if (currentView === 'today') {
    // On Today it goes to the top of Recent instead.
    patchSession(sessionId, { lastUsedAt: new Date().toISOString() });
  }
  pushState();
}

// ---- the worktree Claude works in ---------------------------------------------------------------

interface ToolHook {
  cwd?: string;
  tool_name?: string;
  tool_input?: { file_path?: unknown; path?: unknown; notebook_path?: unknown; command?: unknown };
}

/** Tools that change a file; only these move a session back to its own checkout. */
const WRITING_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const ARG = String.raw`(?:"([^"]+)"|'([^']+)'|([^\s;&|)]+))`;
const CD_RE = new RegExp(String.raw`(?:^|[\s;&|(])(?:cd|pushd)\s+${ARG}`, 'g');
const GIT_C_RE = new RegExp(String.raw`\bgit\s+-C\s+${ARG}`, 'g');

/** The folders a tool call works in: the files it reads or writes, and where its commands cd to. */
function toolFolders(data: ToolHook, base: string): string[] {
  const input = data.tool_input ?? {};
  const found: string[] = [];
  for (const value of [input.file_path, input.path, input.notebook_path]) if (typeof value === 'string' && value) found.push(value);
  if (typeof input.command === 'string') {
    for (const re of [CD_RE, GIT_C_RE]) {
      for (const m of input.command.matchAll(re)) found.push(m[1] ?? m[2] ?? m[3]);
    }
  }
  // Claude's own folder counts too: it is a worktree when Claude moved into one and stayed there.
  if (typeof data.cwd === 'string' && data.cwd) found.unshift(data.cwd);
  const home = app.getPath('home');
  return found
    .filter((p) => p && !p.includes('$'))
    .map(fromBashPath)
    .map((p) => (p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : path.resolve(base, p)));
}

/**
 * Claude's Bash on Windows is Git Bash, whose commands name drives as `/c/Users/...`; Node needs
 * `C:/Users/...`. Elsewhere a path stays as it is.
 */
function fromBashPath(p: string): string {
  if (process.platform !== 'win32') return p;
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${m[2] ?? '/'}` : p;
}

/** The nearest folder that exists, for a path that may name a file or something not written yet. */
function existingDir(p: string): string {
  let dir = p;
  for (let i = 0; i < 40 && dir !== path.dirname(dir); i++) {
    try {
      if (fs.statSync(dir).isDirectory()) return dir;
    } catch {
      // not there (yet)
    }
    dir = path.dirname(dir);
  }
  return '';
}

/** What `gitWhere` answered per folder, for a minute: tool calls come in bursts. */
const whereCache = new Map<string, { at: number; where: Awaited<ReturnType<typeof gitWhere>> }>();
async function where(dir: string): Promise<Awaited<ReturnType<typeof gitWhere>>> {
  const hit = whereCache.get(dir);
  if (hit && Date.now() - hit.at < 60_000) return hit.where;
  const answer = await gitWhere(dir);
  whereCache.set(dir, { at: Date.now(), where: answer });
  return answer;
}

/**
 * Claude often works in a worktree it reaches with `cd` or by path while the terminal stays in the
 * main checkout. Any touch of a linked worktree other than the terminal's own repository makes it
 * the session's worktree. A file written in the terminal's own repository takes it back at once.
 * When a turn ends, its last call that touched a repository decides (`endTurn`): a worktree keeps
 * it, anything else takes it back, so going in, fixing and coming out in one turn leaves no chip.
 * Answers what the call touched: 'worktree', 'repo' (a repository that is no worktree, the
 * terminal's own included; a command counts its own folder) or 'none' (only files outside any
 * repository, such as Claude's memory or skills, which say nothing about where the work is).
 */
type Touch = 'worktree' | 'repo' | 'none';

/** Programs whose work has nothing to do with the folder they run in. */
const FOLDERLESS = new Set(['curl', 'gh', 'sleep', 'echo', 'printf', 'date', 'jq', 'open', 'osascript', 'which', 'true', 'false', 'export', 'env', 'say', 'afplay', 'wc', 'head', 'tail', 'sort', 'uniq', 'tr', 'cut', 'base64', 'security', 'pbcopy', 'kill', 'ps', 'lsof']);

/**
 * Whether a command works in the folder it runs in: false when every program in it (split at
 * `&&`, `||`, `;`, `|`) is one of FOLDERLESS, so a `curl` or `gh` after work in a worktree is no
 * sign Claude went back to the main checkout.
 */
function usesItsFolder(command: string): boolean {
  const programs = command
    .split(/&&|\|\||[;|\n]/)
    .map((part) => part.trim().replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)*/, '').split(/\s+/)[0] ?? '')
    .filter(Boolean);
  // On Windows a program may be named with its extension (`curl.exe`).
  const name = (p: string) => (process.platform === 'win32' ? path.basename(p).replace(/\.exe$/i, '').toLowerCase() : path.basename(p));
  return programs.length === 0 || programs.some((p) => !FOLDERLESS.has(name(p)));
}
async function followWorktree(sessionId: string, ...calls: ToolHook[]): Promise<Touch> {
  const session = findSession(sessionId);
  if (!session) return 'none';
  const own = await where(session.cwd);
  let next: string | null = null;
  let touch: Touch = 'none';
  for (const call of calls) {
    const writes = WRITING_TOOLS.has(call.tool_name ?? '');
    const command = typeof call.tool_input?.command === 'string' && usesItsFolder(call.tool_input.command);
    for (const folder of toolFolders(call, session.cwd)) {
      const dir = existingDir(folder);
      if (!dir) continue;
      const repo = await where(dir);
      if (!repo) continue;
      // Claude's own folder comes with every call; it is where the work is only for a command.
      const counts = folder !== call.cwd || command;
      if (own && repo.top === own.top) {
        if (writes && folder !== call.cwd) next = '';
        if (counts && touch === 'none') touch = 'repo';
      } else if (repo.worktree) {
        next = repo.top;
        touch = 'worktree';
      } else if (counts && touch === 'none') touch = 'repo';
    }
  }
  if (next !== null && next !== findSession(sessionId)?.workPath) {
    // A worktree newly entered brings its ticket back, even after the user emptied the old one.
    patchSession(sessionId, next ? { workPath: next, ticketOff: false } : { workPath: next });
    void readHeads();
  }
  return touch;
}

/** Per session, the worktree checks of the turn under way: one promise per tool call, in order. */
const turnCalls = new Map<string, Promise<Touch>[]>();

/**
 * The turn is over: if its last call that touched a repository was not in a worktree, the work
 * left it, so forget the worktree. A turn of talk only, or of files outside any repository, keeps it.
 */
async function endTurn(sessionId: string): Promise<void> {
  const checks = turnCalls.get(sessionId);
  turnCalls.delete(sessionId);
  if (!checks?.length) return;
  const last = (await Promise.all(checks)).filter((t) => t !== 'none').pop();
  if (last !== 'repo') return;
  if (!findSession(sessionId)?.workPath) return;
  patchSession(sessionId, { workPath: '' });
  void readHeads();
}

/**
 * At start, each session's conversation is read back: the last turn that used tools decides, as
 * it would have live (a worktree it touched, or none, which forgets the one shown). Work done
 * before this version, or while the app was closed, shows too.
 */
async function backfillWorktrees(): Promise<void> {
  for (const session of store.get().sessions) {
    if (!session.claudeSessionId) continue;
    const calls = recentToolCalls(session.claudeSessionId);
    if (!calls.length) continue;
    const last = calls[calls.length - 1].turn;
    const touches: Touch[] = [];
    for (const call of calls.filter((c) => c.turn === last)) touches.push(await followWorktree(session.id, call as ToolHook));
    turnCalls.set(session.id, touches.map((t) => Promise.resolve(t)));
    await endTurn(session.id);
  }
}

/** Keeps the title Claude gave a conversation, so the session is recognisable before it is back. */
function rememberTitles(): void {
  for (const session of store.get().sessions) {
    if (!terminals.getHook(session.id)) continue;
    const title = terminals.title(session.id);
    if (title && title !== session.autoTitle) patchSession(session.id, { autoTitle: title });
  }
}

// ---- Sessions -------------------------------------------------------------------------------

/** Every stored terminal comes back on start; the ones that had Claude get it back too. */
function resumeAll(): void {
  const sessions = [...store.get().sessions].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
  sessions.forEach((session, i) => {
    // Marked until it is opened, so the list shows what came back on its own.
    if (session.id !== store.get().selectedSessionId) restored.add(session.id);
    setTimeout(() => {
      if (!terminals.isRunning(session.id)) startSession(session);
    }, i * RESUME_SPACING_MS);
  });
}

function sanitize(s: string): string {
  return s.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
}

function selectSession(id: string): void {
  unseen.delete(id);
  restored.delete(id);
  store.update((d) => {
    d.selectedSessionId = id;
    const s = d.sessions.find((x) => x.id === id);
    if (s) s.lastUsedAt = new Date().toISOString();
  });
  pushState();
}

function generalFolder(): string {
  const folder = store.get().settings.generalFolder || app.getPath('home');
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

function addProjectFor(folder: string): Project {
  const id = randomUUID();
  // The first colour no project has yet; when all are taken, they go round again.
  const used = new Set(store.get().projects.map((p) => p.color));
  const color = PROJECT_COLORS.find((c) => !used.has(c)) ?? PROJECT_COLORS[store.get().projects.length % PROJECT_COLORS.length];
  const project: Project = { id, name: path.basename(folder), path: folder, color };
  store.update((d) => {
    d.projects.push(project);
    d.openProjectIds.push(id);
  });
  return project;
}

async function newSession(input: NewSession, options: { routineId?: string; select?: boolean; cwd?: string } = {}): Promise<Session> {
  const project = input.projectId === NO_PROJECT ? null : store.get().projects.find((p) => p.id === input.projectId);
  if (input.projectId !== NO_PROJECT && !project) throw new Error('The project no longer exists.');
  // Only the run of a scheduled task may be without a project.
  if (!project && !options.routineId) throw new Error('Choose a project first.');
  const ticket = input.ticket.trim().toUpperCase();
  const branch = input.branch.trim();
  const asked = input.cwd && fs.existsSync(input.cwd) && fs.statSync(input.cwd).isDirectory() ? input.cwd : undefined;
  let cwd = options.cwd ?? asked ?? (project ? project.path : generalFolder());
  if (!fs.existsSync(cwd)) throw new Error(`Folder ${cwd} does not exist.`);
  const worktree = !!project && input.worktree;
  if (worktree) {
    if (!branch) throw new Error('A worktree needs a branch name.');
    cwd = await createWorktree(project!.path, sanitize(`wt-${ticket || branch}`), branch);
  }
  const now = new Date().toISOString();
  const prompt = input.claude ? (input.prompt?.trim() ?? '') : '';
  const resumeId = input.resumeId && /^[0-9a-f-]{36}$/.test(input.resumeId) ? input.resumeId : '';
  if (resumeId && store.get().sessions.some((s) => s.claudeSessionId === resumeId)) throw new Error('That conversation is already open in a session.');
  const session: Session = {
    id: randomUUID(),
    projectId: project ? project.id : NO_PROJECT,
    // A resumed conversation keeps the name Claude gave it, until Claude renames it.
    title: resumeId ? '' : input.title.trim(),
    autoTitle: resumeId ? input.title.trim() : '',
    ticket,
    cwd,
    branch: worktree ? branch : '',
    worktree,
    claudeSessionId: resumeId || (input.claude ? randomUUID() : ''),
    hasConversation: !!resumeId || !!prompt,
    claudeActive: !!resumeId || input.claude,
    routineId: options.routineId,
    workPath: '',
    createdAt: now,
    lastUsedAt: now,
  };
  store.update((d) => {
    d.sessions.push(session);
    if (options.select !== false) d.selectedSessionId = session.id;
    if (project && !d.openProjectIds.includes(project.id)) d.openProjectIds.push(project.id);
  });
  const autorun = resumeId
    ? claudeCommand(['--resume', resumeId])
    : input.claude
      ? claudeCommand(['--session-id', session.claudeSessionId, ...(prompt ? [prompt] : [])])
      : '';
  startSession(session, autorun);
  pushState();
  return session;
}

function result(sessionId: string | null = null, error: string | null = null): ActionResult {
  return { state: view(), sessionId, error };
}

function message(e: unknown): string {
  return String((e as Error)?.message ?? e);
}

// ---- Routines -------------------------------------------------------------------------------

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Whether the schedule already started this routine today. A run by hand does not count (trying a
 * task out must not cancel its timed run), and neither does a run from before the schedule was
 * last changed (a task moved to a later time today runs at the new time).
 */
function scheduledToday(routine: Routine): boolean {
  const day = today();
  const armed = routine.armedAt ? new Date(routine.armedAt).getTime() : 0;
  return store.get().runs.some((r) => {
    if (r.routineId !== routine.id || r.reason === 'manual') return false;
    const d = new Date(r.startedAt);
    if (d.getTime() < armed) return false;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === day;
  });
}

/** Starts a routine: one new Claude session that gets the instructions, then each step when the turn before it has ended. */
async function runRoutine(routine: Routine, reason: RoutineRun['reason']): Promise<Session> {
  const messages = [routine.instructions, ...routine.steps].map((s) => s.trim()).filter(Boolean);
  if (!messages.length) throw new Error('This routine has no instructions and no steps yet.');
  const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  // One run per task is kept: earlier runs that are no longer busy close when a new one starts,
  // so a daily task does not pile up a session a day.
  const stale = store.get().sessions.filter((s) => s.routineId === routine.id && !['working', 'blocked'].includes(terminals.status(s.id)));
  for (const s of stale) {
    terminals.kill(s.id);
    queues.delete(s.id);
    unseen.delete(s.id);
  }
  if (stale.length) {
    store.update((d) => {
      d.sessions = d.sessions.filter((s) => !stale.some((x) => x.id === s.id));
      if (d.selectedSessionId && !d.sessions.some((s) => s.id === d.selectedSessionId)) d.selectedSessionId = null;
    });
  }
  const session = await newSession(
    { projectId: routine.projectId, title: `${routine.name} · ${time}`, ticket: '', branch: '', worktree: false, claude: true, prompt: messages[0] },
    { routineId: routine.id, select: reason === 'manual' },
  );
  if (messages.length > 1) queues.set(session.id, messages.slice(1));
  store.update((d) => {
    d.runs.push({ routineId: routine.id, sessionId: session.id, startedAt: new Date().toISOString(), reason });
    d.runs = d.runs.slice(-200);
  });
  const why = reason === 'vpn' ? 'you connected to the VPN' : reason === 'missed' ? 'caught up after start' : reason === 'time' ? 'on schedule' : 'started by hand';
  if (reason === 'manual') {
    if (process.env.RP_DEBUG) console.log(`[run] ${routine.name} | by hand`);
  } else {
    notify(`Routine started: ${routine.name}`, `${messages.length} ${messages.length === 1 ? 'step' : 'steps'} · ${why}`, session.id);
  }
  pushState();
  return session;
}

function checkVpn(): Promise<void> {
  const host = store.get().settings.vpnHost.trim();
  if (!host) {
    if (vpn !== null) {
      vpn = null;
      pushState();
    }
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    dns.lookup(host, (err) => {
      const now = !err;
      if (now !== vpn) {
        // Bitbucket answers only on the VPN: load again as soon as it is back.
        if (now && vpn === false && !process.env.RP_NO_WORK) void work.refresh();
        vpn = now;
        pushState();
      }
      resolve();
    });
  });
}

let ticking = false;
async function schedulerTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await checkVpn();
    // On the VPN, yet a server did not answer on the last load: try again rather than wait for the
    // next round (the first try after the VPN came up may have run before its routes did).
    if (vpn && work.offline() && !process.env.RP_NO_WORK) void work.refresh();
    const now = new Date();
    const weekday = now.getDay() >= 1 && now.getDay() <= 5;
    for (const routine of store.get().settings.routines) {
      if (!routine.enabled || routine.trigger === 'manual') continue;
      if (routine.weekdaysOnly && !weekday) continue;
      if (scheduledToday(routine)) continue;
      const [h, m] = routine.time.split(':').map(Number);
      const due = new Date(now);
      due.setHours(h || 0, m || 0, 0, 0);
      if (now < due) continue;
      // Set after today's time had passed: it was not missed, it starts tomorrow.
      if (routine.armedAt && new Date(routine.armedAt) > due) continue;
      try {
        if (routine.trigger === 'vpn') {
          if (vpn) await runRoutine(routine, 'vpn');
        } else {
          await runRoutine(routine, now.getTime() - due.getTime() <= ON_TIME_WINDOW_MS ? 'time' : 'missed');
        }
      } catch (e) {
        notify(`Routine did not start: ${routine.name}`, message(e));
        // Recorded as a run so a broken routine is reported once a day, not every 30 seconds.
        store.update((d) => {
          d.runs.push({ routineId: routine.id, sessionId: '', startedAt: new Date().toISOString(), reason: 'missed' });
        });
      }
    }
  } finally {
    ticking = false;
  }
}

// ---- IPC ------------------------------------------------------------------------------------

async function pickFolder(): Promise<string | null> {
  // End-to-end tests cannot drive the native folder dialog; they name the folder instead.
  if (process.env.RP_E2E_PICK_FOLDER) return process.env.RP_E2E_PICK_FOLDER;
  const picked = await dialog.showOpenDialog(win!, {
    title: 'Add project',
    message: 'Choose the folder of the repository you work in',
    buttonLabel: 'Add project',
    properties: ['openDirectory', 'createDirectory'],
  });
  return picked.canceled ? null : picked.filePaths[0];
}

ipcMain.handle('getState', () => view());

ipcMain.handle('addProject', async (): Promise<ActionResult> => {
  const folder = await pickFolder();
  if (!folder) return result();
  try {
    const id = (store.get().projects.find((p) => p.path === folder) ?? addProjectFor(folder)).id;
    // A project opens with a terminal in it, so there is something to work in right away.
    const first = store.get().sessions.find((s) => s.projectId === id);
    const session = first ?? (await newSession({ projectId: id, title: '', ticket: '', branch: '', worktree: false, claude: false }));
    selectSession(session.id);
    return result(session.id);
  } catch (e) {
    return result(null, message(e));
  }
});

ipcMain.handle('renameProject', (_e, id: string, name: string) => {
  store.update((d) => {
    const p = d.projects.find((x) => x.id === id);
    if (p && name.trim()) p.name = name.trim();
  });
  return view();
});

ipcMain.handle('setProjectColor', (_e, id: string, color: string) => {
  if (PROJECT_COLORS.includes(color)) {
    store.update((d) => {
      const p = d.projects.find((x) => x.id === id);
      if (p) p.color = color;
    });
  }
  return view();
});

ipcMain.handle('listConversations', () => listConversations(new Set(store.get().sessions.map((s) => s.claudeSessionId).filter(Boolean))));

ipcMain.handle('resumeConversation', async (_e, conversation: ClaudeConversation): Promise<ActionResult> => {
  try {
    const already = store.get().sessions.find((s) => s.claudeSessionId === conversation.id);
    if (already) {
      selectSession(already.id);
      return result(already.id);
    }
    // The project whose folder it was held in; a worktree made here belongs to its repository's project.
    const owner = store.get().sessions.find((s) => s.cwd === conversation.cwd && s.projectId);
    let project = store.get().projects.find((p) => p.path === conversation.cwd) ?? store.get().projects.find((p) => p.id === owner?.projectId);
    if (!project) {
      project = addProjectFor(conversation.cwd);
    }
    const session = await newSession({ projectId: project.id, title: conversation.title, ticket: '', branch: '', worktree: false, claude: true, resumeId: conversation.id }, { cwd: conversation.cwd });
    return result(session.id);
  } catch (e) {
    return result(null, message(e));
  }
});

ipcMain.handle('removeProject', (_e, id: string) => {
  for (const s of store.get().sessions.filter((x) => x.projectId === id)) terminals.kill(s.id);
  store.update((d) => {
    d.projects = d.projects.filter((p) => p.id !== id);
    d.sessions = d.sessions.filter((s) => s.projectId !== id);
    d.openProjectIds = d.openProjectIds.filter((p) => p !== id);
    if (d.selectedSessionId && !d.sessions.some((s) => s.id === d.selectedSessionId)) d.selectedSessionId = null;
  });
  return view();
});

ipcMain.handle('createSession', async (_e, input: NewSession): Promise<ActionResult> => {
  try {
    const session = await newSession(input);
    return result(session.id);
  } catch (e) {
    return result(null, message(e));
  }
});

ipcMain.handle('removeSession', (_e, id: string) => {
  terminals.kill(id);
  queues.delete(id);
  unseen.delete(id);
  restored.delete(id);
  background.delete(id);
  store.update((d) => {
    d.sessions = d.sessions.filter((s) => s.id !== id);
    if (d.selectedSessionId === id) d.selectedSessionId = null;
  });
  return view();
});

/** `ticketOff`: the user emptied a ticket that was read from the branch, so none is shown. */
ipcMain.handle('renameSession', (_e, id: string, title: string, ticket: string, ticketOff = false) => {
  const key = ticket.trim().toUpperCase();
  patchSession(id, { title: title.trim(), ticket: key, ticketOff: !key && ticketOff });
  return view();
});

ipcMain.handle('selectSession', (_e, id: string) => selectSession(id));

/** Sets by hand the worktree a session works in: a folder to pick, or '' to forget it. */
ipcMain.handle('setWorkPath', async (_e, id: string, pick: boolean): Promise<ActionResult> => {
  const session = findSession(id);
  if (!session) return result(null, 'The session no longer exists.');
  if (!pick) {
    patchSession(id, { workPath: '' });
    void readHeads();
    return result(id);
  }
  const answer = await dialog.showOpenDialog(win!, {
    title: 'The worktree this session works in',
    defaultPath: session.workPath || path.dirname(session.cwd),
    properties: ['openDirectory'],
  });
  const folder = answer.filePaths[0];
  if (answer.canceled || !folder) return result(null, null);
  const repo = await gitWhere(folder);
  if (!repo) return result(null, 'That folder is not in a git repository.');
  const own = await gitWhere(session.cwd);
  patchSession(id, { workPath: own && repo.top === own.top ? '' : repo.top });
  void readHeads();
  return result(id);
});
ipcMain.handle('startPlan', (_e, input: NewPlan) => {
  const fail = (error: string) => ({ state: view(), planId: null, error });
  const pipeline = store.get().settings.pipelines.find((p) => p.id === input.pipelineId);
  if (!pipeline || !pipeline.steps.length) return fail('Choose a pipeline with at least one step.');
  const raw = input.input.trim();
  if (!raw) return fail(`Give the ${pipeline.inputLabel.toLowerCase() || 'input'}.`);
  // A key, or the key in a Jira link (the last one, so a board link's selectedIssue wins).
  const found = (/([A-Za-z][A-Za-z0-9]{1,9}-\d{1,7})(?!.*[A-Za-z][A-Za-z0-9]{1,9}-\d)/.exec(raw)?.[1] ?? '').toUpperCase();
  const ticket = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/.test(found) ? found : '';
  if (pipeline.ticketInput && !ticket) return fail('Give a ticket key, like PROJ-123, or its Jira link.');
  const project = store.get().projects.find((p) => p.id === input.projectId);
  if (!project) return fail('Choose a project: the run reads its code.');
  if (store.get().plans.some((p) => p.pipelineId === pipeline.id && p.input === raw && p.status === 'running')) return fail('That run is already going.');
  const plan: Plan = {
    id: randomUUID(),
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    input: raw,
    ticket,
    summary: input.summary.trim(),
    projectId: project.id,
    cwd: project.path,
    note: input.note.trim(),
    status: 'running',
    steps: pipeline.steps.map((s) => ({ name: s.id, title: s.title, description: s.description, status: 'waiting', startedAt: '', endedAt: '', toolCount: 0, events: [] })),
    claudeSessionId: randomUUID(),
    overviewPath: '',
    overviewTracked: false,
    error: '',
    createdAt: new Date().toISOString(),
    endedAt: '',
    seen: false,
  };
  store.update((d) => {
    d.plans.unshift(plan);
    d.plans = d.plans.slice(0, 40);
  });
  void plans.run(plan.id, JSON.parse(JSON.stringify(pipeline)));
  return { state: view(), planId: plan.id, error: null };
});
ipcMain.handle('defaultPipelines', () => defaultPipelines());
ipcMain.handle('draftPipeline', async (_e, description: string) => {
  try {
    // A folder of its own: no project's CLAUDE.md steers the draft.
    const cwd = path.join(app.getPath('userData'), 'drafts');
    fs.mkdirSync(cwd, { recursive: true });
    return { pipeline: await draftPipeline(description, defaultPipelines()[0], cwd), error: null };
  } catch (e) {
    return { pipeline: null, error: message(e) };
  }
});
ipcMain.handle('postJiraComment', (_e, ticket: string, markdown: string) => work.postComment(ticket, markdown));
ipcMain.handle('searchConversations', (_e, query: string) => searchConversations(query, new Set(store.get().sessions.map((s) => s.claudeSessionId).filter(Boolean))));
ipcMain.handle('stopPlan', (_e, id: string) => plans.stop(id));
ipcMain.handle('removePlan', (_e, id: string) => {
  plans.stop(id);
  store.update((d) => {
    d.plans = d.plans.filter((p) => p.id !== id);
  });
  return view();
});
ipcMain.handle('readPlanOverview', (_e, id: string) => {
  const plan = store.get().plans.find((p) => p.id === id);
  try {
    return plan?.overviewPath ? fs.readFileSync(plan.overviewPath, 'utf8') : '';
  } catch {
    return '';
  }
});
ipcMain.on('markPlanSeen', (_e, id: string) => {
  const plan = store.get().plans.find((p) => p.id === id);
  if (!plan || plan.seen || plan.status === 'running') return;
  store.update((d) => {
    const p = d.plans.find((x) => x.id === id);
    if (p) p.seen = true;
  });
  pushState();
});
ipcMain.on('setChromeTheme', (_e, theme: 'dark' | 'light') => {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    win.setTitleBarOverlay(WIN_TITLE_BAR[theme === 'light' ? 'light' : 'dark']);
  } catch {
    // a window without an overlay
  }
});
ipcMain.handle('readClipboard', () => clipboard.readText());
ipcMain.on('writeClipboard', (_e, text: string) => {
  if (typeof text === 'string' && text) clipboard.writeText(text);
});

ipcMain.on('relaunch', () => {
  app.relaunch();
  app.quit();
});
ipcMain.on('setView', (_e, view: string) => {
  currentView = view;
});

ipcMain.handle('setOpenProjects', (_e, ids: string[]) => {
  store.update((d) => {
    d.openProjectIds = ids;
  });
});

ipcMain.handle('ensureRunning', (_e, id: string, cols: number, rows: number) => {
  const session = findSession(id);
  if (!session) return '';
  if (!fs.existsSync(session.cwd)) {
    return `\x1b[31mThe folder of this session no longer exists:\x1b[0m\r\n${session.cwd}\r\n\r\nMove it back, or close the session from its menu.\r\n`;
  }
  if (terminals.status(id) === 'sleeping') startSession(session, autorunFor(session), cols, rows);
  else terminals.resize(id, cols, rows);
  return terminals.buffer(id);
});

ipcMain.handle('restart', (_e, id: string) => {
  const session = findSession(id);
  if (session) startSession(session);
});

ipcMain.on('write', (_e, id: string, data: string) => terminals.write(id, data));
ipcMain.on('resize', (_e, id: string, cols: number, rows: number) => terminals.resize(id, cols, rows));
ipcMain.handle('gitInfo', (_e, cwd: string) => gitInfo(cwd));
ipcMain.handle('gitDiff', (_e, cwd: string, change: { status: string; path: string }) => gitDiff(cwd, change));
ipcMain.handle('gitLog', (_e, cwd: string) => gitLog(cwd));
ipcMain.handle('gitShow', (_e, cwd: string, hash: string) => gitShow(cwd, hash));
ipcMain.handle('testNotification', () => {
  if (process.env.RP_DEBUG) console.log('[notify] test');
  signal('done', true);
  if (!HIDDEN && Notification.isSupported()) new Notification({ title: APP_NAME, body: 'This is how a finished session looks.', silent: store.get().settings.sound }).show();
});
ipcMain.handle('refreshWork', async () => {
  await work.rereadTokensAndRefresh();
  await readTokens();
});

/**
 * The IntelliJ to open files in: the one running now, else an installed one (Ultimate before
 * Community). Not the Toolbox `idea` script: it may point at another edition than the one in use.
 */
function findIdea(): Promise<string> {
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'command'], { windowsHide: true, timeout: 5000 }, (_err, out) => {
      const running = /(\/\S.*?IntelliJ IDEA[^/]*\.app)\/Contents\/MacOS\/idea/.exec(out ?? '')?.[1];
      const home = app.getPath('home');
      const installed = [path.join(home, 'Applications/IntelliJ IDEA.app'), '/Applications/IntelliJ IDEA.app', path.join(home, 'Applications/IntelliJ IDEA Ultimate.app'), '/Applications/IntelliJ IDEA CE.app'].find((p) => fs.existsSync(p));
      resolve(running ?? installed ?? '');
    });
  });
}

/** Windows: the idea64.exe that runs now, else '' (the file is then shown in its folder). */
function findIdeaWindows(): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', '(Get-Process idea64 -ErrorAction SilentlyContinue | Select-Object -First 1).Path'],
      { timeout: 8000, windowsHide: true },
      (_err, out) => resolve((out ?? '').trim().split(/\r?\n/)[0] ?? ''),
    );
  });
}

/**
 * Opens a file in IntelliJ, at its line when the reference has one ("Foo.java:42"). A path not
 * found under `base` as written is looked up by name among the files git knows there.
 */
ipcMain.handle('openInIde', async (_e, base: string, ref: string): Promise<string> => {
  const m = /^(.*?)(?::(\d+))?(?:[-:]\d+)?$/.exec(ref.trim());
  if (!m) return 'Not a file reference.';
  const [, name, line] = m;
  let file = path.isAbsolute(name) ? name : path.join(base, name);
  if (!fs.existsSync(file)) {
    const found = await new Promise<string>((resolve) =>
      execFile('git', ['-C', base, 'ls-files', '--', `*${name.startsWith('/') ? name : `/${name}`}`, name], { windowsHide: true, env: childEnv(), timeout: 8000 }, (_err, out) => resolve((out ?? '').split('\n')[0] ?? '')),
    );
    if (!found) return `${name} is not in ${path.basename(base)}.`;
    file = path.join(base, found);
  }
  if (process.env.RP_DEBUG) console.log(`[ide] ${file}${line ? ` line ${line}` : ''}`);
  // A test run never opens the IDE.
  if (HIDDEN) return '';
  if (process.platform === 'win32') {
    // The running idea64.exe takes the file over from a second start, at its line.
    const exe = await findIdeaWindows();
    // Shown in its folder, not opened: Windows would run a .bat, .js or .exe instead of showing it.
    if (!exe) {
      shell.showItemInFolder(path.normalize(file));
      return '';
    }
    execFile(exe, [...(line ? ['--line', line] : []), file], { env: childEnv(), windowsHide: true }, (err) => err && shell.showItemInFolder(path.normalize(file)));
    return '';
  }
  // Finding the running IntelliJ works on macOS and Windows; elsewhere the system's default app opens the file.
  const idea = process.platform === 'darwin' ? await findIdea() : '';
  if (!idea) {
    void shell.openPath(file);
    return '';
  }
  // The launcher hands the file to the IntelliJ that runs, the way JetBrains' own scripts do.
  execFile('open', ['-na', path.join(idea, 'Contents/MacOS/idea'), '--args', ...(line ? ['--line', line] : []), file], { windowsHide: true, env: childEnv() }, (err) => err && void shell.openPath(file));
  return '';
});
ipcMain.handle('openExternal', (_e, url: string) => {
  if (url === 'notifications') return shell.openExternal(process.platform === 'win32' ? 'ms-settings:notifications' : NOTIFICATION_SETTINGS);
  if (/^https:\/\//.test(url)) return shell.openExternal(url);
});
ipcMain.handle('listSkills', () => listSkills());
ipcMain.handle('openPath', (_e, p: string) => shell.openPath(p));

ipcMain.handle('saveSettings', async (_e, settings: Settings, secrets?: Secrets) => {
  const old = store.get().settings;
  const before = new Map(old.routines.map((r) => [r.id, r]));
  const now = new Date().toISOString();
  store.update((d) => {
    d.settings = {
      ...settings,
      routines: settings.routines.map((r) => {
        const old = before.get(r.id);
        const same = old && old.enabled === r.enabled && old.trigger === r.trigger && old.time === r.time && old.weekdaysOnly === r.weekdaysOnly;
        return { ...r, armedAt: same ? old.armedAt : now };
      }),
    };
  });
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.openAtLogin });
  void schedulerTick();
  const integrations = old.jiraSite !== settings.jiraSite || old.jiraEmail !== settings.jiraEmail || old.bitbucketUrl !== settings.bitbucketUrl || old.github !== settings.github;
  if (secrets && (secrets.jiraToken !== undefined || secrets.bitbucketToken !== undefined)) {
    work.saveSecrets(secrets);
    await readTokens();
    void work.refresh();
  } else if (integrations) void work.refresh();
  return view();
});

ipcMain.handle('runRoutine', async (_e, id: string): Promise<ActionResult> => {
  const routine = store.get().settings.routines.find((r) => r.id === id);
  if (!routine) return result(null, 'The routine no longer exists.');
  try {
    const session = await runRoutine(routine, 'manual');
    return result(session.id);
  } catch (e) {
    return result(null, message(e));
  }
});

// ---- Window ---------------------------------------------------------------------------------

function createWindow(): void {
  win = new BrowserWindow({
    // RP_WIDTH: a narrower window for layout checks.
    width: Number(process.env.RP_WIDTH) || 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#0e0e0e',
    ...(process.platform === 'win32'
      ? // The toolbar is the title bar; Windows draws its minimise/maximise/close buttons over its right end.
        { titleBarStyle: 'hidden' as const, titleBarOverlay: WIN_TITLE_BAR.dark }
      : { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 22 } }),
    title: APP_NAME,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !HIDDEN,
    },
  });
  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  if (!HIDDEN) win.once('ready-to-show', () => win?.show());
  win.on('focus', () => {
    if (process.platform === 'win32') win?.flashFrame(false);
    const selected = store.get().selectedSessionId;
    if (selected && currentView === 'session' && unseen.delete(selected)) pushState();
    if (!process.env.RP_NO_WORK) work.refreshIfStaleOrOffline(WORK_ON_FOCUS_MS);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('closed', () => {
    win = null;
  });

  // Self-check used during development: RP_SCREENSHOT=<file.png> saves the window and quits.
  const shot = process.env.RP_SCREENSHOT;
  if (shot) {
    const delay = Number(process.env.RP_SCREENSHOT_DELAY || 6000);
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const image = await win!.webContents.capturePage();
        fs.writeFileSync(shot, image.toPNG());
        app.quit();
      }, delay);
    });
  }
}

app.whenReady().then(async () => {
  // Windows shows toast notifications only for an app with an id (the same as electron-builder's appId).
  if (process.platform === 'win32') {
    app.setAppUserModelId('dev.local.wranglr');
    // No menu bar: its accelerators (Ctrl+R reload, Ctrl+W close, Ctrl+C copy …) would take keys
    // the shell and Claude need. The window handles its own shortcuts (Ctrl+Shift+…).
    Menu.setApplicationMenu(null);
    ensureStartMenuShortcut();
  }
  if (HIDDEN) app.dock?.hide();
  if (!app.isPackaged && !HIDDEN) {
    try {
      // Run from the checkout, macOS shows Electron's own icon; this at least puts ours in the Dock.
      app.dock?.setIcon(path.join(__dirname, '../../build/icon.png'));
    } catch {
      // no icon rendered yet
    }
  }
  try {
    writeHookSettings(hookSettingsFile);
    const zshDir = path.join(app.getPath('userData'), 'shell', 'zsh');
    writeShellIntegration(zshDir);
    terminals.zshDir = zshDir;
    hooks = await startHookServer(onHook);
  } catch {
    hooks = null; // terminals still work; Claude in them is then not tracked
  }
  work.init();
  // A change on the user's pull requests: a banner; a click opens the PR.
  work.onPrChange = (c) => {
    signal(/failed|conflict|Changes requested|Review asked|New task/.test(c.title) ? 'needs' : 'done');
    notify(c.title, c.body, undefined, c.url);
  };
  createWindow();
  if (!process.env.RP_NO_RESUME) resumeAll();
  void readHeads();
  setTimeout(() => void backfillWorktrees(), 1500);
  setInterval(() => void readHeads(), GIT_HEAD_MS);
  void readTokens();
  if (!process.env.RP_NO_WORK) setTimeout(() => work.start(WORK_EVERY_MS), 2500);
  askForNotifications();
  watchForUpdate();
  setInterval(rememberTitles, 3000);
  setInterval(checkInterrupts, INTERRUPT_CHECK_MS);
  setTimeout(() => void schedulerTick(), 3000);
  setInterval(() => void schedulerTick(), SCHEDULER_MS);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

/**
 * Windows shows an app's notifications only when a Start menu shortcut carries its app id. The
 * installed app writes (or points back at itself) that shortcut on every start, so a move or
 * reinstall keeps working. Not for a run from the checkout or a test.
 */
function ensureStartMenuShortcut(): void {
  if (!app.isPackaged || HIDDEN) return;
  try {
    const link = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${APP_NAME}.lnk`);
    const options = { target: process.execPath, cwd: path.dirname(process.execPath), appUserModelId: 'dev.local.wranglr', description: 'Claude Code sessions, grouped by project' };
    shell.writeShortcutLink(link, fs.existsSync(link) ? 'update' : 'create', options);
  } catch {
    // no shortcut: everything but notifications still works
  }
}

/**
 * The first start of the installed app sends one notification: macOS then asks the user whether
 * Wranglr may notify, so nobody has to find the app in System Settings first.
 */
function askForNotifications(): void {
  if (HIDDEN || !app.isPackaged || store.get().settings.notificationsAsked || !Notification.isSupported()) return;
  setTimeout(() => {
    new Notification({ title: APP_NAME, body: 'You will hear from Wranglr when Claude is done or needs you.', silent: true }).show();
    store.update((d) => {
      d.settings.notificationsAsked = true;
    });
    pushState();
  }, 1500);
}

app.on('before-quit', () => {
  quitting = true;
  plans.stopAll();
  terminals.killAll();
});
app.on('window-all-closed', () => app.quit());
