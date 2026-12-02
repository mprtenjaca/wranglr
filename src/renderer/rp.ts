import type { RpApi } from '../shared/types';

declare global {
  interface Window {
    rp: RpApi;
  }
}

export const rp: RpApi = window.rp;

/** A ticket key in a text, e.g. PROJ-123. */
export function ticketIn(...texts: string[]): string {
  for (const t of texts) {
    const m = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/.exec(t ?? '');
    if (m) return m[1];
  }
  return '';
}

/**
 * The ticket key in what the user typed or pasted: a key, or a Jira link
 * (".../browse/CORE-1" or "...?selectedIssue=CORE-1"). Empty when there is none.
 */
export function ticketKey(input: string): string {
  const text = input.trim();
  const fromLink = /(?:browse\/|selectedIssue=)([A-Za-z][A-Za-z0-9]{1,9}-\d{1,7})/.exec(text);
  if (fromLink) return fromLink[1].toUpperCase();
  return ticketIn(text.toUpperCase());
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function shortPath(p: string): string {
  return p.replace(/^\/Users\/[^/]+/, '~');
}
