import { rp } from './rp';

/**
 * What differs between macOS and Windows in the window. macOS keeps exactly what it had: ⌘ shortcuts,
 * "Finder", "this Mac". Windows uses Ctrl+Shift+<key> for the app's shortcuts, because plain Ctrl
 * keys belong to the shell and Claude (Ctrl+C, Ctrl+R, Ctrl+P, Ctrl+K …), the way Windows Terminal
 * does it.
 */
export const isWindows = rp.platform === 'win32';

/** The file manager's name, for "Show in …". */
export const FILE_MANAGER = isWindows ? 'Explorer' : 'Finder';

/** How the window names the computer it runs on. */
export const THIS_COMPUTER = isWindows ? 'this PC' : 'this Mac';

/** A shortcut's label: `⌘K` on macOS, `Ctrl+Shift+K` on Windows. */
export function kbd(key: string): string {
  return isWindows ? `Ctrl+Shift+${key.toUpperCase()}` : `⌘${key}`;
}

/** The "submit" chord's label (⌘↩ / Ctrl+Enter). */
export const SUBMIT_KEYS = isWindows ? 'Ctrl+Enter' : '⌘↩';

/**
 * The app-shortcut key of a key event, lower case ('k', '1', ','), or '' when the event is not an
 * app shortcut at all. On Windows Shift changes `e.key` ('K', '!', '<'), so the physical key is read.
 */
export function shortcutKey(e: KeyboardEvent): string {
  if (isWindows) {
    if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return '';
    const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code);
    if (m) return (m[1] ?? m[2]).toLowerCase();
    return e.code === 'Comma' ? ',' : '';
  }
  if (!e.metaKey || e.ctrlKey || e.altKey) return '';
  return e.key.toLowerCase();
}
