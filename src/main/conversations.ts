import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { ClaudeConversation, ConversationHit } from '../shared/types';

/** Read from the end of a transcript first: its title is rewritten as the conversation goes on. */
const TAIL_BYTES = 96 * 1024;
/** When the short tail has no title (a long last turn), a longer one is tried once. */
const LONG_TAIL_BYTES = 768 * 1024;
const PER_FOLDER = 30;
const MAX_LISTED = 150;

// RP_CLAUDE_DIR: a test or demo reads another folder in place of ~/.claude.
const ROOT = path.join(process.env.RP_CLAUDE_DIR || path.join(os.homedir(), '.claude'), 'projects');

function tail(file: string, size: number, bytes: number): string {
  const fd = fs.openSync(file, 'r');
  try {
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    return buffer.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** The last value of a string field in the lines of a given entry type. */
function lastField(text: string, type: string, field: string): string {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(`"type":"${type}"`)) continue;
    try {
      const value = JSON.parse(lines[i])[field];
      if (typeof value === 'string' && value.trim()) return value.trim();
    } catch {
      // a line cut by the tail window
    }
  }
  return '';
}

function lastMatch(text: string, re: RegExp): string {
  let found = '';
  for (const m of text.matchAll(re)) found = m[1];
  return found;
}

function describe(file: string, size: number): { title: string; cwd: string; branch: string } {
  let text = tail(file, size, TAIL_BYTES);
  let title = lastField(text, 'ai-title', 'aiTitle');
  if (!title && size > TAIL_BYTES) {
    text = tail(file, size, LONG_TAIL_BYTES);
    title = lastField(text, 'ai-title', 'aiTitle');
  }
  if (!title) title = lastField(text, 'last-prompt', 'lastPrompt').split('\n')[0].slice(0, 80);
  // JSON-escaped in the file; folder names with quotes or backslashes are rare enough to skip.
  const cwd = lastMatch(text, /"cwd":"([^"\\]+)"/g);
  const branch = lastMatch(text, /"gitBranch":"([^"\\]*)"/g);
  return { title, cwd, branch };
}

/**
 * Lines of a file that hold `query` (case-insensitive, plain text), at most `max`; `max` 1 is a
 * "does it match" check. Windows has no grep, so this is what the search uses there.
 */
async function matchingLines(file: string, query: string, max: number): Promise<string[]> {
  const lower = query.toLowerCase();
  const found: string[] = [];
  const stream = fs.createReadStream(file, { encoding: 'utf8' });
  try {
    for await (const line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      if (line.toLowerCase().includes(lower)) {
        found.push(line);
        if (found.length >= max) break;
      }
    }
  } catch {
    // unreadable or removed while reading
  } finally {
    stream.destroy();
  }
  return found;
}

/** The transcripts under ROOT that hold `query`, as grep -rl would list them. */
async function filesWith(query: string): Promise<string[]> {
  if (process.platform !== 'win32') {
    return (await grep(['-r', '-l', '-i', '-F', '--include=*.jsonl', '-e', query, ROOT])).split('\n').filter(Boolean);
  }
  const files: string[] = [];
  try {
    for (const folder of fs.readdirSync(ROOT)) {
      const dir = path.join(ROOT, folder);
      let names: string[] = [];
      try {
        names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl'));
      } catch {
        continue;
      }
      for (const name of names) files.push(path.join(dir, name));
    }
  } catch {
    return [];
  }
  const hits: string[] = [];
  // A few files at a time: fast enough, and the disk is not flooded.
  for (let i = 0; i < files.length; i += 8) {
    const batch = files.slice(i, i + 8);
    const matched = await Promise.all(batch.map(async (f) => ((await matchingLines(f, query, 1)).length ? f : '')));
    hits.push(...matched.filter(Boolean));
  }
  return hits;
}

function grep(args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile('grep', args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 20000 }, (_err, out) => resolve(out ?? ''));
  });
}

/** The text a transcript line carries: what was said, not its metadata. */
function lineText(line: string): string {
  try {
    const entry = JSON.parse(line) as { message?: { content?: unknown }; summary?: string };
    const content = entry.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((b: { type?: string; text?: string; content?: unknown; input?: unknown }) =>
          b.type === 'text' ? b.text ?? '' : b.type === 'tool_result' ? (typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')) : b.type === 'tool_use' ? JSON.stringify(b.input ?? '') : '',
        )
        .join(' ');
    }
    return entry.summary ?? '';
  } catch {
    return '';
  }
}

/**
 * Every conversation on this machine whose text holds `query` (case-insensitive), newest first,
 * with up to three short excerpts around the hits.
 */
export async function searchConversations(query: string, openIds: Set<string>): Promise<ConversationHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const files = (await filesWith(q)).filter((f) => /[\\/][0-9a-f-]{36}\.jsonl$/.test(f));
  const withTime = files
    .map((file) => {
      try {
        const stat = fs.statSync(file);
        return { file, mtime: stat.mtimeMs, size: stat.size };
      } catch {
        return null;
      }
    })
    .filter((x): x is { file: string; mtime: number; size: number } => !!x)
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 40);
  const lower = q.toLowerCase();
  const hits: ConversationHit[] = [];
  for (const f of withTime) {
    const { title, cwd, branch } = describe(f.file, f.size);
    if (!title) continue;
    const lines =
      process.platform === 'win32'
        ? await matchingLines(f.file, q, 12)
        : (await grep(['-i', '-F', '-m', '12', '-e', q, f.file])).split('\n').filter(Boolean);
    const snippets: string[] = [];
    for (const line of lines) {
      const text = lineText(line).replace(/\s+/g, ' ');
      const at = text.toLowerCase().indexOf(lower);
      if (at < 0) continue;
      const from = Math.max(0, at - 70);
      const snippet = `${from > 0 ? '…' : ''}${text.slice(from, at + q.length + 90)}${at + q.length + 90 < text.length ? '…' : ''}`;
      if (!snippets.includes(snippet)) snippets.push(snippet);
      if (snippets.length === 3) break;
    }
    if (!snippets.length) continue; // only in metadata
    const id = path.basename(f.file, '.jsonl');
    hits.push({ id, title, cwd, branch, lastUsedAt: new Date(f.mtime).toISOString(), open: openIds.has(id), snippets, hits: lines.length });
  }
  return hits;
}

/** Where each conversation's transcript was found, so a check every few seconds does not search. */
const transcriptFiles = new Map<string, string>();
function transcriptFile(conversationId: string): string {
  const known = transcriptFiles.get(conversationId);
  if (known && fs.existsSync(known)) return known;
  try {
    for (const folder of fs.readdirSync(ROOT)) {
      const candidate = path.join(ROOT, folder, `${conversationId}.jsonl`);
      if (fs.existsSync(candidate)) {
        transcriptFiles.set(conversationId, candidate);
        return candidate;
      }
    }
  } catch {
    // no ~/.claude/projects
  }
  return '';
}

/**
 * When the user interrupted the conversation's current turn (Esc, also on a permission request),
 * in ms; 0 when its last message is anything else. Claude Code sends no hook for that, but it
 * writes `[Request interrupted by user…]` as the turn's last entry.
 */
export function interruptedAt(conversationId: string): number {
  if (!/^[0-9a-f-]{36}$/.test(conversationId)) return 0;
  const file = transcriptFile(conversationId);
  if (!file) return 0;
  try {
    const lines = tail(file, fs.statSync(file).size, 16 * 1024).split('\n').reverse();
    for (const line of lines) {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
      let entry: { type?: string; timestamp?: string; message?: { content?: unknown } };
      try {
        entry = JSON.parse(line);
      } catch {
        continue; // the first line, cut by the window
      }
      if (entry.type !== 'user' && entry.type !== 'assistant') continue;
      const content = entry.message?.content;
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((b: { text?: unknown }) => (typeof b?.text === 'string' ? b.text : '')).join('') : '';
      if (entry.type !== 'user' || !text.startsWith('[Request interrupted by user')) return 0;
      return Date.parse(entry.timestamp ?? '') || 0;
    }
  } catch {
    // unreadable now; the next check tries again
  }
  return 0;
}

/** How much of a transcript's end is read for the folders its last tool calls worked in. */
const TOOLS_TAIL_BYTES = 2 * 1024 * 1024;

/**
 * The inputs of the last tool calls in a conversation, oldest first, each with the folder Claude
 * was in at that moment: what the PostToolUse hook would have reported, read back from the
 * transcript for a conversation that ran while the app was not watching.
 */
export function recentToolCalls(conversationId: string): { cwd?: string; tool_name?: string; tool_input?: Record<string, unknown>; turn: number }[] {
  if (!/^[0-9a-f-]{36}$/.test(conversationId)) return [];
  let file = '';
  try {
    for (const folder of fs.readdirSync(ROOT)) {
      const candidate = path.join(ROOT, folder, `${conversationId}.jsonl`);
      if (fs.existsSync(candidate)) {
        file = candidate;
        break;
      }
    }
  } catch {
    return [];
  }
  if (!file) return [];
  const calls: { cwd?: string; tool_name?: string; tool_input?: Record<string, unknown>; turn: number }[] = [];
  // A turn starts with a message the user typed (a tool result also comes as a user entry).
  let turn = 0;
  try {
    const text = tail(file, fs.statSync(file).size, TOOLS_TAIL_BYTES);
    for (const line of text.split('\n')) {
      const typed = line.includes('"type":"user"') && !line.includes('"tool_result"') && !line.includes('"isMeta":true');
      if (!typed && !line.includes('"tool_use"')) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; cwd?: string; message?: { content?: string | { type?: string; name?: string; input?: Record<string, unknown> }[] } };
        if (entry.type === 'user') {
          turn += 1;
          continue;
        }
        const content = entry.message?.content;
        for (const block of Array.isArray(content) ? content : []) {
          if (block?.type === 'tool_use' && block.input) calls.push({ cwd: entry.cwd, tool_name: block.name, tool_input: block.input, turn });
        }
      } catch {
        // the first line, cut by the window
      }
    }
  } catch {
    return [];
  }
  return calls;
}

/**
 * The Claude Code conversations on this machine, newest first: every folder Claude was used in,
 * not only the projects added to the app. `openIds` are the ones already in a Wranglr session.
 */
export function listConversations(openIds: Set<string>): ClaudeConversation[] {
  let folders: string[] = [];
  try {
    folders = fs.readdirSync(ROOT);
  } catch {
    return [];
  }
  const files: { id: string; file: string; mtime: number; size: number }[] = [];
  for (const folder of folders) {
    const dir = path.join(ROOT, folder);
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).filter((f) => /^[0-9a-f-]{36}\.jsonl$/.test(f));
    } catch {
      continue;
    }
    const inFolder = names
      .map((f) => {
        const file = path.join(dir, f);
        try {
          const stat = fs.statSync(file);
          return { id: f.slice(0, 36), file, mtime: stat.mtimeMs, size: stat.size };
        } catch {
          return null;
        }
      })
      .filter((x): x is { id: string; file: string; mtime: number; size: number } => !!x)
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, PER_FOLDER);
    files.push(...inFolder);
  }
  files.sort((a, b) => b.mtime - a.mtime);

  const out: ClaudeConversation[] = [];
  for (const f of files.slice(0, MAX_LISTED)) {
    try {
      const { title, cwd, branch } = describe(f.file, f.size);
      // No title means no message was ever sent; no folder means it cannot be opened anywhere.
      if (!title || !cwd || !fs.existsSync(cwd)) continue;
      out.push({ id: f.id, title, cwd, branch, lastUsedAt: new Date(f.mtime).toISOString(), open: openIds.has(f.id) });
    } catch {
      // an unreadable transcript is left out
    }
  }
  return out;
}
