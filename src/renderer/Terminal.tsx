import { useEffect, useRef } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { isWindows, shortcutKey } from './platform';
import { rp } from './rp';

export type ThemeName = 'dark' | 'light';

const THEMES: Record<ThemeName, ITheme> = {
  dark: {
    background: '#121212',
    foreground: '#ededed',
    cursor: '#f5f5f5',
    cursorAccent: '#121212',
    selectionBackground: '#2c3340',
    black: '#1e1e1e',
    red: '#f87171',
    green: '#34d399',
    yellow: '#fbbf24',
    blue: '#6cb6ff',
    magenta: '#d9a0ff',
    cyan: '#5fe3d6',
    white: '#d4d4d4',
    brightBlack: '#7a7a7a',
    brightRed: '#fca5a5',
    brightGreen: '#6ee7b7',
    brightYellow: '#fcd34d',
    brightBlue: '#93c5fd',
    brightMagenta: '#e9c2ff',
    brightCyan: '#99f6e4',
    brightWhite: '#f5f5f5',
  },
  light: {
    background: '#fcfcfb',
    foreground: '#1f2328',
    cursor: '#1f2328',
    cursorAccent: '#fcfcfb',
    selectionBackground: '#cfe3ff',
    black: '#1f2328',
    red: '#c9372c',
    green: '#1a7f5a',
    yellow: '#9a6700',
    blue: '#0969da',
    magenta: '#8250df',
    cyan: '#1b7c83',
    white: '#6e7781',
    brightBlack: '#57606a',
    brightRed: '#a40e26',
    brightGreen: '#116329',
    brightYellow: '#7d4e00',
    brightBlue: '#0550ae',
    brightMagenta: '#6639ba',
    brightCyan: '#136f76',
    brightWhite: '#8c959f',
  },
};

interface Entry {
  term: Terminal;
  /** Output arriving before the session's saved screen was written is already part of that screen. */
  ready: boolean;
}

const entries = new Map<string, Entry>();
let listening = false;
let currentTheme: ThemeName = 'dark';

function listen(): void {
  if (listening) return;
  listening = true;
  rp.onData((id, data) => {
    const entry = entries.get(id);
    if (entry?.ready) entry.term.write(data);
  });
}

/** Switches every open terminal, and the ones opened later, to a theme. */
export function setTerminalTheme(name: ThemeName): void {
  currentTheme = name;
  for (const entry of entries.values()) entry.term.options.theme = THEMES[name];
}

/** Keys the app handles itself instead of sending them to the terminal. */
export function isAppShortcut(e: KeyboardEvent): boolean {
  const k = shortcutKey(e);
  return k === 'k' || k === 'n' || k === 't' || k === 'b' || k === 'j' || k === 'p' || k === ',' || /^[1-9]$/.test(k);
}

/**
 * Windows has no Edit menu doing copy and paste for the terminal, so the terminal does it, as
 * Windows Terminal does: Ctrl+C copies when text is selected (else it interrupts, as always),
 * Ctrl+Shift+C copies, Ctrl+V and Ctrl+Shift+V paste. Returns true when the key was used here.
 */
function windowsClipboardKey(term: Terminal, e: KeyboardEvent): boolean {
  if (!isWindows || e.type !== 'keydown' || !e.ctrlKey || e.altKey || e.metaKey) return false;
  if (e.code === 'KeyC' && (e.shiftKey || term.hasSelection())) {
    const text = term.getSelection();
    if (text) rp.writeClipboard(text);
    term.clearSelection();
    return true;
  }
  if (e.code === 'KeyV') {
    void rp.readClipboard().then((text) => text && term.paste(text));
    return true;
  }
  return false;
}

export function focusTerminal(id: string): void {
  entries.get(id)?.term.focus();
}

/** Types into a session as if the user had: the text, and Enter when `submit` is set. */
export function sendToSession(id: string, text: string, submit: boolean): void {
  rp.write(id, submit ? `${text}\r` : text);
  focusTerminal(id);
}

export function TerminalView({ sessionId, visible }: { sessionId: string; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const fit = useRef<FitAddon | null>(null);

  useEffect(() => {
    listen();
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", Menlo, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      letterSpacing: 0,
      cursorBlink: true,
      cursorStyle: 'bar',
      macOptionIsMeta: true,
      scrollback: 20000,
      allowProposedApi: true,
      theme: THEMES[currentTheme],
    });
    const fitAddon = new FitAddon();
    fit.current = fitAddon;
    term.loadAddon(fitAddon);
    term.loadAddon(new WebLinksAddon((_e, url) => window.open(url)));
    term.attachCustomKeyEventHandler((e) => {
      if (windowsClipboardKey(term, e)) {
        e.preventDefault();
        return false;
      }
      return !isAppShortcut(e);
    });
    term.open(host.current!);
    // GPU rendering keeps long Claude output smooth; on a lost GPU context xterm falls back to the DOM renderer.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // no WebGL: the DOM renderer stays
    }
    try {
      fitAddon.fit();
    } catch {
      // not laid out yet
    }
    const entry: Entry = { term, ready: false };
    entries.set(sessionId, entry);
    term.onData((data) => rp.write(sessionId, data));
    term.onResize(({ cols, rows }) => rp.resize(sessionId, cols, rows));
    void rp.ensureRunning(sessionId, term.cols, term.rows).then((saved) => {
      if (saved) term.write(saved);
      entry.ready = true;
    });
    const observer = new ResizeObserver(() => {
      if (host.current && host.current.offsetWidth > 0) {
        try {
          fitAddon.fit();
        } catch {
          // ignore while hidden
        }
      }
    });
    observer.observe(host.current!);
    return () => {
      observer.disconnect();
      entries.delete(sessionId);
      term.dispose();
    };
  }, [sessionId]);

  useEffect(() => {
    if (!visible) return;
    const id = requestAnimationFrame(() => {
      try {
        fit.current?.fit();
      } catch {
        // ignore
      }
      focusTerminal(sessionId);
    });
    return () => cancelAnimationFrame(id);
  }, [visible, sessionId]);

  return <div className="term-host" ref={host} style={{ display: visible ? 'block' : 'none' }} />;
}

// ---- sound ------------------------------------------------------------------------------------

let audio: AudioContext | null = null;

/** Two soft notes up when Claude is done; three, down and up, when it needs you. */
export function chime(kind: 'done' | 'needs'): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    const notes = kind === 'done' ? [659.25, 880] : [880, 659.25, 880];
    const start = ctx.currentTime + 0.02;
    notes.forEach((frequency, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = start + i * 0.14;
      osc.type = 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.5);
    });
  } catch {
    // no audio device: the notification and the Dock still say it
  }
}
