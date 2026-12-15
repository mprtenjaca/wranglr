import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as pty from '@lydell/node-pty';
import type { LiveStatus } from '../shared/types';

interface Live {
  proc: pty.IPty;
  /** The output and exit subscriptions; dropped before the process is ended. */
  subscriptions: { dispose(): void }[];
  buffer: string;
  startedAt: number;
  title: string;
  /** Claude Code's title starts with ✳ while it waits and with a spinner while it works. */
  waiting: boolean;
  exited: boolean;
}

/** The mark Claude Code puts before its title while it waits for the user. */
const WAITING_MARK = '✳';

/** How much of a terminal's output is kept, so a window that shows it again gets its screen back. */
const MAX_BUFFER = 500_000;

const TITLE_RE = /\x1b\](?:0|2);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Markers one Claude Code session leaves for the processes it starts. A session that inherits them
 * believes it is a child of another one and, among other things, does not save its transcript, so
 * it could never be resumed. They are set when the app itself is started from inside Claude Code.
 */
const INHERITED_SESSION_MARKERS = [
  /^HERDR_/,
  /^CLAUDECODE$/,
  /^CLAUDE_CODE_CHILD_/,
  /^CLAUDE_CODE_SESSION_/,
  /^CLAUDE_CODE_MESSAGING_/,
  /^CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SSE_PORT|TMPDIR)$/,
  /^CLAUDE_(PID|TMPDIR|EFFORT)$/,
];

/** The environment a terminal starts in: this app's, minus what would make Claude think it runs inside another session. */
export function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (INHERITED_SESSION_MARKERS.some((re) => re.test(key))) delete env[key];
  }
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.LANG = env.LANG || 'en_US.UTF-8';
  // An app opened from the Finder gets a bare PATH; Windows apps inherit the user's PATH as it is.
  if (process.platform !== 'win32') {
    env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', env.PATH]
      .filter(Boolean)
      .join(':');
  }
  return env;
}

/**
 * zsh startup files that run the user's own, then do two things for a Wranglr terminal:
 * wrap `claude`, so a Claude typed by hand reports to the app like one the app started, and run the
 * command the app asked for (WRANGLR_AUTORUN) before the first prompt. zsh reads its startup files
 * from ZDOTDIR; each file here points ZDOTDIR back at the user's folder while their file runs.
 */
const ZSH_FILES: Record<string, string> = {
  '.zshenv': `WRANGLR_ZDOTDIR=$ZDOTDIR
ZDOTDIR=\${WRANGLR_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zshenv ]] && . $ZDOTDIR/.zshenv
WRANGLR_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$WRANGLR_ZDOTDIR
`,
  '.zprofile': `ZDOTDIR=\${WRANGLR_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zprofile ]] && . $ZDOTDIR/.zprofile
WRANGLR_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$WRANGLR_ZDOTDIR
`,
  '.zshrc': `# /etc/zshrc has just set HISTFILE from ZDOTDIR, which is this folder: point it back at the user's history.
[[ $HISTFILE == $ZDOTDIR/* ]] && HISTFILE=\${WRANGLR_USER_ZDOTDIR:-$HOME}/.zsh_history
ZDOTDIR=\${WRANGLR_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zshrc ]] && . $ZDOTDIR/.zshrc
WRANGLR_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$WRANGLR_ZDOTDIR
if [[ -n $RP_HOOK_URL && -f $RP_HOOK_SETTINGS ]]; then
  function claude { command claude --settings "$RP_HOOK_SETTINGS" "$@" }
fi
`,
  '.zlogin': `ZDOTDIR=\${WRANGLR_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zlogin ]] && . $ZDOTDIR/.zlogin
unset WRANGLR_ZDOTDIR WRANGLR_USER_ZDOTDIR
if [[ -n $WRANGLR_AUTORUN ]]; then
  wranglr_autorun=$WRANGLR_AUTORUN
  unset WRANGLR_AUTORUN
  eval "$wranglr_autorun"
  unset wranglr_autorun
fi
`,
};

/**
 * The PowerShell counterpart of the zsh files, run with `-NoExit -EncodedCommand` after the user's
 * own profile: wraps `claude`, so a Claude typed by hand reports to the app like one the app
 * started, and runs the command the app asked for (WRANGLR_AUTORUN) before the first prompt. An
 * encoded command is not a script file, so the execution policy does not block it.
 */
const POWERSHELL_INTEGRATION = `
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
if ($env:RP_HOOK_URL -and $env:RP_HOOK_SETTINGS -and (Test-Path -LiteralPath $env:RP_HOOK_SETTINGS)) {
  function global:claude {
    $wranglrClaude = Get-Command claude -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $wranglrClaude) { Write-Error 'claude is not on the PATH.'; return }
    & $wranglrClaude.Source --settings $env:RP_HOOK_SETTINGS @args
  }
}
if ($env:WRANGLR_AUTORUN) {
  $wranglrAutorun = $env:WRANGLR_AUTORUN
  Remove-Item Env:WRANGLR_AUTORUN
  Invoke-Expression $wranglrAutorun
  Remove-Variable wranglrAutorun
}
`;

/** PowerShell 7 when it is installed, else the Windows PowerShell every Windows has. */
let windowsShell: string | null = null;
export function powerShell(): string {
  if (windowsShell) return windowsShell;
  try {
    const out = execFileSync('where', ['pwsh.exe'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    windowsShell = out.split(/\r?\n/)[0].trim() || 'powershell.exe';
  } catch {
    windowsShell = 'powershell.exe';
  }
  return windowsShell;
}

/**
 * One argument of a PowerShell command line, single-quoted. Windows PowerShell 5.1 hands
 * arguments to programs without escaping their double quotes (a prompt `say "hi"` would reach
 * Claude as `say hi`), so for it they are escaped the way Windows programs read them back.
 * PowerShell 7.3 and later pass arguments correctly by themselves.
 */
export function psQuote(s: string): string {
  let value = s;
  if (!/pwsh(\.exe)?$/i.test(powerShell())) {
    value = value.replace(/(\\*)"/g, (_m, slashes: string) => `${slashes}${slashes}\\"`);
    // An argument with a space gets wrapped in quotes; backslashes before that closing quote double.
    if (/\s/.test(value)) value = value.replace(/(\\+)$/, '$1$1');
  }
  // PowerShell reads the typographic single quotes (U+2018 to U+201B) as quotes too: all are doubled.
  return `'${value.replace(/['\u2018-\u201b]/g, '$&$&')}'`;
}

export function writeShellIntegration(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(ZSH_FILES)) fs.writeFileSync(path.join(dir, name), text);
  // A history file here would come from a version that did not point HISTFILE back; it is not the user's.
  fs.rmSync(path.join(dir, '.zsh_history'), { force: true });
}

/** What Claude Code's hooks last reported for a terminal. None means no Claude runs in it. */
export type HookState = 'idle' | 'working' | 'blocked';

export class Terminals {
  private readonly live = new Map<string, Live>();
  private readonly hook = new Map<string, HookState>();
  private lastStatuses = '';
  /** The folder of the zsh integration, when it was written. */
  zshDir = '';

  constructor(
    private readonly onData: (id: string, data: string) => void,
    private readonly onChange: () => void,
    private readonly onExit: (id: string) => void,
    /** Claude's title went from a spinner back to ✳: it waits for the user. */
    private readonly onWaiting: (id: string) => void = () => {},
  ) {
    setInterval(() => this.tick(), 1000);
  }

  /** Claude's title shows it waiting for the user (✳). */
  isWaiting(id: string): boolean {
    return this.live.get(id)?.waiting ?? false;
  }

  /**
   * Opens a login shell in the folder, as a terminal app would, so it has the user's PATH, tokens
   * and aliases. `autorun` is a command to run in it before the first prompt (Claude, usually);
   * when that command ends, the shell stays.
   */
  start(id: string, cwd: string, autorun: string, cols: number, rows: number, extraEnv: Record<string, string> = {}): void {
    this.kill(id);
    const windows = process.platform === 'win32';
    // Windows: PowerShell with the user's profile, then the integration (claude wrapper, autorun);
    // the shell stays open after the command. See docs/windows.md.
    const shell = windows ? powerShell() : process.env.SHELL || '/bin/zsh';
    const env = { ...childEnv(), ...extraEnv } as Record<string, string>;
    let args = windows
      ? ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(POWERSHELL_INTEGRATION, 'utf16le').toString('base64')]
      : ['-l', '-i'];
    if (windows && autorun) env.WRANGLR_AUTORUN = autorun;
    if (!windows && path.basename(shell) === 'zsh' && this.zshDir) {
      env.WRANGLR_USER_ZDOTDIR = process.env.ZDOTDIR || os.homedir();
      env.ZDOTDIR = this.zshDir;
      if (autorun) env.WRANGLR_AUTORUN = autorun;
    } else if (!windows && autorun) {
      // Other shells get no integration: the command runs first, then an interactive shell replaces it.
      args = ['-l', '-i', '-c', `${autorun}; exec ${shellQuote(shell)} -l -i`];
    }
    const proc = pty.spawn(shell, args, {
      name: 'xterm-256color',
      cols: Math.max(cols, 20),
      rows: Math.max(rows, 5),
      cwd,
      env,
    });
    const live: Live = { proc, subscriptions: [], buffer: '', startedAt: Date.now(), title: '', waiting: false, exited: false };
    // node-pty calls these from native code: an exception that escapes them aborts the whole app
    // ("uncaught exception of type Napi::Error"), so each one is contained here.
    const onData = proc.onData((data) => {
      try {
        if (this.live.get(id) !== live) return;
        live.buffer = (live.buffer + data).slice(-MAX_BUFFER);
        let match: RegExpExecArray | null;
        TITLE_RE.lastIndex = 0;
        while ((match = TITLE_RE.exec(data)) !== null) {
          live.title = match[1].replace(/^[^\p{L}\p{N}]+/u, '').trim();
          const waiting = match[1].trimStart().startsWith(WAITING_MARK);
          // From a spinner back to ✳: Claude stopped, also when the user interrupted it, which
          // sends no Stop hook.
          if (waiting && !live.waiting) this.onWaiting(id);
          live.waiting = waiting;
        }
        this.onData(id, data);
      } catch (e) {
        console.error('[terminal] output handler failed:', e);
      }
    });
    const onExit = proc.onExit(() => {
      try {
        if (this.live.get(id) !== live) return;
        live.exited = true;
        this.hook.delete(id);
        this.onExit(id);
        this.onChange();
      } catch (e) {
        console.error('[terminal] exit handler failed:', e);
      }
    });
    live.subscriptions.push(onData, onExit);
    this.live.set(id, live);
    this.onChange();
  }

  isRunning(id: string): boolean {
    const live = this.live.get(id);
    return !!live && !live.exited;
  }

  buffer(id: string): string {
    return this.live.get(id)?.buffer ?? '';
  }

  /** The title the program in the terminal set last. */
  title(id: string): string {
    return this.live.get(id)?.title ?? '';
  }

  status(id: string): LiveStatus {
    const live = this.live.get(id);
    if (!live) return 'sleeping';
    if (live.exited) return 'exited';
    return this.hook.get(id) ?? 'shell';
  }

  getHook(id: string): HookState | undefined {
    return this.hook.get(id);
  }

  /** `null` when Claude has left the terminal. */
  setHook(id: string, state: HookState | null): void {
    if (state) this.hook.set(id, state);
    else this.hook.delete(id);
    this.tick();
  }

  write(id: string, data: string): void {
    const live = this.live.get(id);
    if (!live || live.exited) return;
    live.proc.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const live = this.live.get(id);
    if (!live || live.exited) return;
    try {
      live.proc.resize(Math.max(cols, 20), Math.max(rows, 5));
    } catch {
      // the process may be exiting between the check and the call
    }
  }

  kill(id: string): void {
    const live = this.live.get(id);
    if (!live) return;
    this.live.delete(id);
    this.hook.delete(id);
    // Unsubscribed first: during app shutdown a late callback into a torn-down JS environment
    // aborts the process ("uncaught exception of type Napi::Error").
    for (const s of live.subscriptions) {
      try {
        s.dispose();
      } catch {
        // already gone
      }
    }
    if (!live.exited) {
      try {
        live.proc.kill();
      } catch {
        // already gone
      }
    }
  }

  killAll(): void {
    for (const id of [...this.live.keys()]) this.kill(id);
  }

  private tick(): void {
    const statuses = [...this.live.keys()].map((id) => `${id}:${this.status(id)}:${this.title(id)}`).join('|');
    if (statuses !== this.lastStatuses) {
      this.lastStatuses = statuses;
      this.onChange();
    }
  }
}
