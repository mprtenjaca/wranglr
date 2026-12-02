import { useEffect, useMemo, useRef, useState } from 'react';
import type { GitChange, GitInfo, GitLogLine, GitText } from '../shared/types';
import { Branch, Close, Refresh } from './Icons';
import { rp, timeAgo } from './rp';

/** What the diff pane shows: a title, and where its text comes from. */
export interface DiffRequest {
  title: string;
  subtitle: string;
  load(): Promise<GitText>;
}

const STATUS_CLASS: Record<string, string> = { M: 'mod', A: 'add', D: 'del', R: 'mod', '?': 'new', U: 'del' };
const MIN_WIDTH = 260;
const MAX_WIDTH = 900;

// ---- the commit graph ---------------------------------------------------------------------------

const LANE = 7; // width of one character of git's graph drawing
const LANE_COLORS = ['#6cb6ff', '#d9a0ff', '#5fe3d6', '#ffb38a', '#ff9ecb', '#8c9eff', '#d6c08a'];

/** One row of `git log --graph`, drawn as lines and a dot instead of the characters git prints. */
function Graph({ text, height }: { text: string; height: number }) {
  const width = Math.max(text.length, 1) * LANE + 4;
  const parts: React.ReactNode[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === ' ') continue;
    const x = i * LANE + LANE / 2 + 2;
    const color = LANE_COLORS[Math.floor(i / 2) % LANE_COLORS.length];
    if (c === '|' || c === '*') parts.push(<line key={`v${i}`} x1={x} y1={0} x2={x} y2={height} stroke={color} strokeWidth="1.6" />);
    if (c === '*') parts.push(<circle key={`c${i}`} cx={x} cy={height / 2} r="3.6" fill={color} stroke="var(--chrome)" strokeWidth="1.5" />);
    if (c === '/') parts.push(<line key={`s${i}`} x1={x + LANE} y1={0} x2={x - LANE} y2={height} stroke={color} strokeWidth="1.6" />);
    if (c === '\\') parts.push(<line key={`b${i}`} x1={x - LANE} y1={0} x2={x + LANE} y2={height} stroke={color} strokeWidth="1.6" />);
    if (c === '_' || c === '-') parts.push(<line key={`h${i}`} x1={x - LANE} y1={height / 2} x2={x + LANE} y2={height / 2} stroke={color} strokeWidth="1.6" />);
  }
  return (
    <svg className="graph" width={width} height={height} aria-hidden="true">
      {parts}
    </svg>
  );
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  const days = (Date.now() - d.getTime()) / 86400000;
  if (days < 1) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (days < 7) return d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: days > 300 ? '2-digit' : undefined });
}

function History({ cwd, onOpenDiff }: { cwd: string; onOpenDiff(request: DiffRequest): void }) {
  const [lines, setLines] = useState<GitLogLine[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void rp.gitLog(cwd).then((l) => alive && setLines(l));
    const t = setInterval(() => document.visibilityState === 'visible' && void rp.gitLog(cwd).then((l) => alive && setLines(l)), 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [cwd, tick]);
  if (!lines) return <div className="muted pad">Reading…</div>;
  if (!lines.length) return <div className="muted pad">No commits on this branch yet.</div>;
  return (
    <div className="log">
      <div className="log-head">
        <span className="panel-label">{lines.filter((l) => l.commit).length} newest commits, everyone's</span>
        <button className="icon-btn small" aria-label="Refresh" title="Refresh" onClick={() => setTick((n) => n + 1)}>
          <Refresh />
        </button>
      </div>
      {lines.map((line, i) => {
        const c = line.commit;
        if (!c) {
          return (
            <div className="log-gap" key={i}>
              <Graph text={line.graph} height={10} />
            </div>
          );
        }
        return (
          <button
            key={c.hash}
            className="log-row"
            title={`${c.subject}\n${c.author} · ${new Date(c.date).toLocaleString('en-GB')} · ${c.short}`}
            onClick={() => onOpenDiff({ title: c.subject, subtitle: `${c.short} · ${c.author} · ${timeAgo(c.date)}`, load: () => rp.gitShow(cwd, c.hash) })}
          >
            <Graph text={line.graph} height={26} />
            <span className="log-subject">{c.subject}</span>
            {c.refs.slice(0, 2).map((r) => (
              <span className="ref" key={r}>
                {r.replace(/^tag: /, '').replace(/^origin\//, '↑ ')}
              </span>
            ))}
            <span className="log-author">{c.author}</span>
            <span className="log-date">{shortDate(c.date)}</span>
          </button>
        );
      })}
    </div>
  );
}

function Changes({ cwd, info, onOpenDiff }: { cwd: string; info: GitInfo; onOpenDiff(request: DiffRequest): void }) {
  return (
    <>
      {info.lastCommit && (
        <div className="git-block">
          <div className="panel-label">Last commit</div>
          <div className="git-commit">
            <span className="mono blue">{info.lastCommit.split('  ')[0]}</span>
            <span>{info.lastCommit.split('  ').slice(1).join('  ')}</span>
          </div>
        </div>
      )}
      <div className="git-block">
        <div className="panel-label">
          Changes <span className="muted">{info.changes.length || ''}</span>
        </div>
        {info.changes.length === 0 && <div className="muted small-text">No uncommitted changes.</div>}
        <ul className="changes">
          {info.changes.map((c: GitChange) => {
            const clean = c.path.replace(/\/$/, '');
            return (
              <li key={c.path}>
                <button className="change" title={`${c.path} · show the change`} onClick={() => onOpenDiff({ title: clean.split('/').pop() ?? clean, subtitle: c.path, load: () => rp.gitDiff(cwd, c) })}>
                  <span className={`chg ${STATUS_CLASS[c.status[0]] ?? 'mod'}`}>{c.status}</span>
                  <span className="chg-path">
                    <span className="chg-file">{clean.split('/').pop()}</span>
                    <span className="chg-dir">{clean.split('/').slice(0, -1).join('/')}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

export function GitPanel({
  folder,
  worktree,
  width,
  onWidth,
  onOpenDiff,
}: {
  /** The terminal's folder. */
  folder: string;
  /** A worktree Claude works in from that terminal; shown first when there is one. */
  worktree: string;
  width: number;
  onWidth(width: number): void;
  onOpenDiff(request: DiffRequest): void;
}) {
  const [which, setWhich] = useState<'worktree' | 'folder'>('worktree');
  // A session that starts working in a worktree shows it.
  useEffect(() => setWhich('worktree'), [worktree]);
  const cwd = worktree && which === 'worktree' ? worktree : folder;
  const [info, setInfo] = useState<GitInfo | null>(null);
  const [tab, setTab] = useState<'changes' | 'history'>('changes');
  useEffect(() => {
    let alive = true;
    setInfo(null);
    const load = () => {
      // The panel of a window nobody looks at does not keep running git.
      if (document.visibilityState !== 'visible') return;
      void rp.gitInfo(cwd).then((i) => alive && setInfo(i));
    };
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [cwd]);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const move = (ev: MouseEvent) => onWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + (startX - ev.clientX))));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <aside className="gitpanel" aria-label="Git" style={{ width }}>
      <div
        className="resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the git panel"
        tabIndex={0}
        onMouseDown={startResize}
        onDoubleClick={() => onWidth(340)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') onWidth(Math.min(MAX_WIDTH, width + 24));
          if (e.key === 'ArrowRight') onWidth(Math.max(MIN_WIDTH, width - 24));
        }}
        title="Drag to resize · double-click to reset"
      />
      <div className="panel-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'changes'} className={tab === 'changes' ? 'on' : ''} onClick={() => setTab('changes')}>
          Changes{info?.ok && info.changes.length ? ` ${info.changes.length}` : ''}
        </button>
        <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>
          History
        </button>
      </div>
      <div className="panel-body">
        {worktree && (
          <div className="git-source">
            <div className="segmented small" role="group" aria-label="Which folder">
              <button className={which === 'worktree' ? 'on' : ''} aria-pressed={which === 'worktree'} onClick={() => setWhich('worktree')} title={worktree}>
                Worktree · {worktree.split('/').pop()}
              </button>
              <button className={which === 'folder' ? 'on' : ''} aria-pressed={which === 'folder'} onClick={() => setWhich('folder')} title={folder}>
                Terminal folder
              </button>
            </div>
          </div>
        )}
        {!info && <div className="muted pad">Reading…</div>}
        {info && !info.ok && <div className="muted pad">This folder is not a git repository.</div>}
        {info?.ok && (
          <>
            <div className="git-branch">
              <Branch />
              <span className="mono">{info.branch}</span>
              {info.ahead > 0 && <span className="pill">↑ {info.ahead}</span>}
              {info.behind > 0 && <span className="pill">↓ {info.behind}</span>}
            </div>
            {tab === 'changes' ? <Changes cwd={cwd} info={info} onOpenDiff={onOpenDiff} /> : <History cwd={cwd} onOpenDiff={onOpenDiff} />}
          </>
        )}
      </div>
    </aside>
  );
}

// ---- the diff pane ------------------------------------------------------------------------------

interface DiffLine {
  kind: 'file' | 'hunk' | 'add' | 'del' | 'ctx' | 'text';
  text: string;
  old?: number;
  new?: number;
}

/** More lines than this are not drawn; the pane says so. */
const MAX_LINES = 8000;

/** Turns a unified diff into rows with line numbers. Text before the first file (a commit's message) stays as it is. */
export function parseDiff(text: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const raw of text.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const m = / b\/(.*)$/.exec(raw);
      out.push({ kind: 'file', text: m ? m[1] : raw.slice(11) });
      inHunk = false;
      continue;
    }
    if (raw.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
      if (m) {
        oldNo = Number(m[1]);
        newNo = Number(m[2]);
      }
      out.push({ kind: 'hunk', text: raw });
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      // The bookkeeping lines of a file header say nothing the file name and the hunks do not.
      if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|similarity index)/.test(raw)) continue;
      out.push({ kind: 'text', text: raw });
      continue;
    }
    if (raw.startsWith('+')) out.push({ kind: 'add', text: raw.slice(1), new: newNo++ });
    else if (raw.startsWith('-')) out.push({ kind: 'del', text: raw.slice(1), old: oldNo++ });
    else if (raw.startsWith('\\')) out.push({ kind: 'text', text: raw });
    else out.push({ kind: 'ctx', text: raw.slice(1), old: oldNo++, new: newNo++ });
  }
  return out;
}

export function DiffView({ request, onClose }: { request: DiffRequest; onClose(): void }) {
  const [result, setResult] = useState<GitText | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    setResult(null);
    void request.load().then((r) => alive && setResult(r));
    return () => {
      alive = false;
    };
  }, [request]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    body.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const lines = useMemo(() => (result ? parseDiff(result.text) : []), [result]);
  const added = lines.filter((l) => l.kind === 'add').length;
  const removed = lines.filter((l) => l.kind === 'del').length;
  const shown = lines.slice(0, MAX_LINES);

  return (
    <div className="diff" role="dialog" aria-label={`Changes: ${request.title}`}>
      <div className="diff-head">
        <div className="diff-title">
          <span className="diff-name">{request.title}</span>
          <span className="diff-sub">{request.subtitle}</span>
        </div>
        {result && (
          <span className="diff-stat">
            <span className="plus">+{added}</span> <span className="minus">−{removed}</span>
          </span>
        )}
        <button className="btn small" onClick={onClose} title="Back to the terminal (Esc)">
          <Close size={12} /> Close
        </button>
      </div>
      <div className="diff-body" ref={body} tabIndex={-1}>
        {!result && <div className="muted pad">Reading…</div>}
        {result && lines.length === 0 && <div className="muted pad">Nothing to show for this change.</div>}
        {shown.map((l, i) => {
          if (l.kind === 'file') return <div className="d-file" key={i}>{l.text}</div>;
          if (l.kind === 'hunk') return <div className="d-hunk" key={i}>{l.text}</div>;
          if (l.kind === 'text') return <div className="d-text" key={i}>{l.text || ' '}</div>;
          return (
            <div className={`d-line ${l.kind}`} key={i}>
              <span className="d-no">{l.old ?? ''}</span>
              <span className="d-no">{l.new ?? ''}</span>
              <span className="d-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
              <span className="d-code">{l.text || ' '}</span>
            </div>
          );
        })}
        {(lines.length > MAX_LINES || result?.truncated) && <div className="d-text muted">The rest of this change is too long to show here.</div>}
      </div>
    </div>
  );
}
