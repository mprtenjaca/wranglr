import { kbd, THIS_COMPUTER } from './platform';
import { useEffect, useMemo, useState } from 'react';
import type { AppState, ClaudeConversation, ConversationHit } from '../shared/types';

/** The text with every occurrence of the query marked, case-insensitive. */
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  let at = 0;
  for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, i + q.length)) {
    parts.push(text.slice(at, i), <mark key={i}>{text.slice(i, i + q.length)}</mark>);
    at = i + q.length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}
import { ClaudeIcon, Refresh, Search } from './Icons';
import { rp, shortPath, timeAgo } from './rp';

/**
 * Every Claude Code conversation on this machine, whatever terminal it was held in. Resume opens
 * one in a session here, in the project of its folder.
 */
export function ConversationsView({
  state,
  folder,
  busy,
  onResume,
  onOpenSession,
  onClearFolder,
  fullText: startFullText,
}: {
  state: AppState;
  /** When set, only conversations held in this folder are listed. */
  folder: string;
  busy: string;
  onResume(conversation: ClaudeConversation): void;
  onOpenSession(id: string): void;
  onClearFolder(): void;
  /** Open on the search through everything said (⌘P), not the title filter. */
  fullText: boolean;
}) {
  const [list, setList] = useState<ClaudeConversation[] | null>(null);
  const [q, setQ] = useState('');
  const [tick, setTick] = useState(0);
  const [fullText, setFullText] = useState(startFullText);
  const [hits, setHits] = useState<ConversationHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => setFullText(startFullText), [startFullText]);
  // The search through the transcripts runs a moment after the last key, not on every key.
  useEffect(() => {
    if (!fullText || q.trim().length < 2) {
      setHits(null);
      return;
    }
    let alive = true;
    setSearching(true);
    const t = setTimeout(() => {
      void rp.searchConversations(q.trim()).then((h) => {
        if (!alive) return;
        setHits(h);
        setSearching(false);
      });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fullText, q, tick]);
  useEffect(() => {
    let alive = true;
    void rp.listConversations().then((l) => alive && setList(l));
    return () => {
      alive = false;
    };
  }, [tick, state.sessions.length]);

  const shown: (ClaudeConversation | ConversationHit)[] = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (fullText && hits) return hits.filter((c) => !folder || c.cwd === folder);
    if (fullText) return [];
    return (list ?? []).filter((c) => (!folder || c.cwd === folder) && (!query || `${c.title} ${c.cwd} ${c.branch}`.toLowerCase().includes(query)));
  }, [list, q, folder, fullText, hits]);
  const projectOf = (cwd: string) => state.projects.find((p) => p.path === cwd);

  return (
    <div className="page">
      <div className="page-inner narrow wide">
        <div className="hero">
          <div>
            <h1>Claude sessions</h1>
            <p className="muted">
              {folder ? `Held in ${shortPath(folder)}.` : `Every conversation on ${THIS_COMPUTER}, from any terminal.`} Resume opens it here; close it where it runs first.
            </p>
          </div>
          {folder && (
            <button className="btn" onClick={onClearFolder}>
              Show all folders
            </button>
          )}
          <button className="icon-btn" aria-label="Refresh" title="Refresh" onClick={() => setTick((n) => n + 1)}>
            <Refresh size={16} />
          </button>
        </div>

        <div className="search-row">
          <div className="segmented" role="group" aria-label="Search in">
            <button type="button" className={!fullText ? 'on' : ''} aria-pressed={!fullText} onClick={() => setFullText(false)}>
              Titles
            </button>
            <button type="button" className={fullText ? 'on' : ''} aria-pressed={fullText} onClick={() => setFullText(true)} title={`Search through everything said in every conversation (${kbd('P')})`}>
              Everything said
            </button>
          </div>
          <div className="filter grow">
            <Search />
            <label htmlFor="cq" className="sr-only">
              {fullText ? 'Search the conversations' : 'Filter conversations'}
            </label>
            <input id="cq" autoFocus={fullText} value={q} onChange={(e) => setQ(e.target.value)} placeholder={fullText ? 'A ticket, a class, an error… in everything said' : 'Filter by title, folder or branch'} />
          </div>
        </div>

        {!fullText && !list && <p className="muted">Reading the conversations…</p>}
        {!fullText && list && shown.length === 0 && <p className="muted">{list.length ? 'Nothing matches.' : `No Claude conversations found on ${THIS_COMPUTER}.`}</p>}
        {fullText && q.trim().length < 2 && <p className="muted">Type at least two characters; it searches what you and Claude said, the commands and their output, in every conversation on {THIS_COMPUTER}.</p>}
        {fullText && q.trim().length >= 2 && searching && <p className="muted">Searching…</p>}
        {fullText && hits && !searching && hits.length === 0 && <p className="muted">No conversation mentions “{q.trim()}”.</p>}
        <ul className="convs">
          {shown.map((c) => {
            const project = projectOf(c.cwd);
            const session = c.open ? state.sessions.find((s) => s.claudeSessionId === c.id) : undefined;
            return (
              <li key={c.id} className="conv">
                <span className="conv-icon">
                  <ClaudeIcon />
                </span>
                <span className="conv-text">
                  <span className="conv-title">{c.title}</span>
                  <span className="conv-sub">
                    {project ? (
                      <span className="proj" style={{ ['--pc' as string]: project.color }}>
                        <span className="proj-dot" />
                        {project.name}
                      </span>
                    ) : (
                      <span className="mono">{shortPath(c.cwd)}</span>
                    )}
                    {c.branch && <span className="mono"> · {c.branch}</span>}
                    <span> · {timeAgo(c.lastUsedAt)}</span>
                  </span>
                  {'snippets' in c &&
                    c.snippets.map((s, i) => (
                      <span key={i} className="conv-snippet">
                        <Highlight text={s} query={q.trim()} />
                      </span>
                    ))}
                </span>
                {session ? (
                  <button className="btn small" onClick={() => onOpenSession(session.id)}>
                    Open
                  </button>
                ) : (
                  <button className="btn small primary" disabled={busy === c.id} onClick={() => onResume(c)}>
                    {busy === c.id ? 'Opening…' : 'Resume'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
