import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type AppState, type NewSession, type Secrets, type Settings, type Skill, type WorkState, type WorkTicket } from '../shared/types';
import { ClaudeIcon, Close, External, Search, Star, TerminalIcon } from './Icons';
import { rp, ticketKey } from './rp';

export function Modal({ title, onClose, children, width = 540 }: { title: string; onClose(): void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Close />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** The value of the project choice that opens the folder picker. */
const ADD_PROJECT = '__add__';

export function NewSessionDialog({
  state,
  projectId,
  prompt: initialPrompt,
  ticket: fromTicket,
  onClose,
  onCreate,
  onAddProject,
}: {
  state: AppState;
  projectId: string;
  prompt?: string;
  /** A Jira ticket the session is for: fills in its key and title. */
  ticket?: WorkTicket;
  onClose(): void;
  /** Answers an error message, or null when the session was created. */
  onCreate(input: NewSession): Promise<string | null>;
  onAddProject(): void;
}) {
  const [project, setProject] = useState(projectId);
  const [claude, setClaude] = useState(true);
  const [prompt, setPrompt] = useState(initialPrompt ?? '');
  const [ticket, setTicket] = useState(fromTicket?.key ?? '');
  const [title, setTitle] = useState(fromTicket?.summary ?? '');
  const [worktree, setWorktree] = useState(false);
  const [branch, setBranch] = useState('');
  /** Until the user edits the branch, it follows the ticket. */
  const [branchEdited, setBranchEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const promptRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => promptRef.current?.focus(), []);

  // A key, or the key in a pasted Jira link.
  const key = ticketKey(ticket) || ticket.trim().toUpperCase();
  const suggested = key ? `feature/${key}` : '';
  const effectiveBranch = branchEdited ? branch : suggested;

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const failed = await onCreate({ projectId: project, claude, prompt, ticket: key, title, worktree, branch: effectiveBranch });
    if (failed) {
      setError(failed);
      setBusy(false);
    }
  };

  return (
    <Modal title={`New session in ${state.projects.find((p) => p.id === project)?.name ?? 'a project'}`} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <div className="row-where">
          <div className="grow">
            <label className="field-label" htmlFor="sproj">
              Project
            </label>
            <select
              id="sproj"
              className="input"
              value={project}
              onChange={(e) => {
                if (e.target.value === ADD_PROJECT) onAddProject();
                else setProject(e.target.value);
              }}
            >
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value={ADD_PROJECT}>Add a project…</option>
            </select>
          </div>
          <div>
            <span className="field-label">Start with</span>
            <div className="segmented" role="group" aria-label="Start with">
              <button type="button" className={claude ? 'on' : ''} aria-pressed={claude} onClick={() => setClaude(true)}>
                <ClaudeIcon size={14} /> Claude
              </button>
              <button type="button" className={!claude ? 'on' : ''} aria-pressed={!claude} onClick={() => setClaude(false)}>
                <TerminalIcon size={14} /> Terminal
              </button>
            </div>
          </div>
        </div>

        {claude && (
          <>
            <label className="field-label" htmlFor="sprompt">
              What should Claude do? <span className="muted">(optional)</span>
            </label>
            <textarea
              id="sprompt"
              ref={promptRef}
              className="input area"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void start();
                }
              }}
              placeholder="A task, or a skill like /review"
            />
          </>
        )}

        <div className="row-2">
          <div>
            <label className="field-label" htmlFor="sticket">
              Ticket <span className="muted">(optional)</span>
            </label>
            <input id="sticket" className="input mono" value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="PROJ-123 or a Jira link" />
            {key && ticket.trim() && key !== ticket.trim() && <p className="help">Ticket {key}</p>}
          </div>
          <div>
            <label className="field-label" htmlFor="stitle">
              Title <span className="muted">(optional)</span>
            </label>
            <input id="stitle" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={claude ? 'Claude names it' : 'Named after the folder'} />
          </div>
        </div>

        {(
          <label className="check">
            <input type="checkbox" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} />
            <span>
              Own worktree
              <small>The session works in its own folder; your main checkout stays yours.</small>
            </span>
          </label>
        )}
        {worktree && (
          <>
            <label className="field-label" htmlFor="sbranch">
              Branch
            </label>
            <input
              id="sbranch"
              className="input mono"
              value={effectiveBranch}
              onChange={(e) => {
                setBranchEdited(true);
                setBranch(e.target.value);
              }}
              placeholder="feature/PROJ-123-…"
            />
          </>
        )}

        {error && <p className="error">{error}</p>}
        {busy && worktree && <p className="help">git checks out the whole tree; in a large repository that takes a minute.</p>}
        <div className="form-actions">
          <span className="hint">
            <kbd>↵</kbd> start
          </span>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? (worktree ? 'Creating the worktree…' : 'Starting…') : 'Start session'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RenameDialog({ title, label, value, onClose, onSave }: { title: string; label: string; value: string; onClose(): void; onSave(value: string): void }) {
  const [draft, setDraft] = useState(value);
  return (
    <Modal title={title} onClose={onClose} width={420}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
        }}
      >
        <label className="field-label" htmlFor="rename">
          {label}
        </label>
        <input id="rename" className="input" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} />
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** A token field: empty keeps what is stored; Forget removes it. */
function TokenField({ id, label, source, envName, value, onChange, onForget, forgotten }: { id: string; label: string; source: AppState['tokens']['jira']; envName: string; value: string; onChange(v: string): void; onForget(): void; forgotten: boolean }) {
  const placeholder = forgotten ? 'removed on Save' : source === 'stored' ? 'stored in the keychain · type to replace' : source === 'env' ? `from ${envName} in your shell · type to override` : 'paste a token';
  return (
    <>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="token-row">
        <input id={id} className="input mono" type="password" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        {source === 'stored' && !forgotten && (
          <button type="button" className="btn ghost small" onClick={onForget}>
            Forget
          </button>
        )}
      </div>
    </>
  );
}

function sideState(side: WorkState['jira'], loaded: boolean): string {
  if (!side.configured) return 'not connected';
  if (side.error) return `error: ${side.error}`;
  return loaded ? 'connected' : 'connecting…';
}

export function SettingsDialog({
  settings,
  tokens,
  work,
  onClose,
  onSave,
  onTest,
}: {
  settings: Settings;
  tokens: AppState['tokens'];
  work: WorkState;
  onClose(): void;
  onSave(s: Settings, secrets: Secrets): void;
  onTest(): void;
}) {
  const [draft, setDraft] = useState(settings);
  const [jiraToken, setJiraToken] = useState('');
  const [bbToken, setBbToken] = useState('');
  const [forget, setForget] = useState({ jira: false, bitbucket: false });
  const secrets = (): Secrets => ({
    jiraToken: forget.jira && !jiraToken ? null : jiraToken || undefined,
    bitbucketToken: forget.bitbucket && !bbToken ? null : bbToken || undefined,
  });
  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="form">
        <span className="field-label">Appearance</span>
        <div className="segmented" role="group" aria-label="Appearance">
          {(['dark', 'light', 'system'] as const).map((theme) => (
            <button key={theme} type="button" className={draft.theme === theme ? 'on' : ''} aria-pressed={draft.theme === theme} onClick={() => setDraft({ ...draft, theme })}>
              {theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : 'Match the system'}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={draft.notifications} onChange={(e) => setDraft({ ...draft, notifications: e.target.checked })} />
          <span>
            Notifications
            <small>When Claude finishes, when it waits for your permission and when a scheduled task starts.</small>
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.sound} onChange={(e) => setDraft({ ...draft, sound: e.target.checked })} />
          <span>
            Sound
            <small>Two soft notes when Claude is done, three when it needs you. The banner itself stays silent, so you hear one sound, not two.</small>
          </span>
        </label>
        <div className="test-row">
          <button type="button" className="btn small" onClick={onTest}>
            Send a test notification
          </button>
          <button type="button" className="btn ghost small" onClick={() => void rp.openExternal('notifications')}>
            Notification settings <External />
          </button>
        </div>

        <span className="field-label section-gap">Jira · {sideState(work.jira, !!work.tickets)}</span>
        <div className="row-2">
          <input className="input mono" aria-label="Jira site" value={draft.jiraSite} onChange={(e) => setDraft({ ...draft, jiraSite: e.target.value })} placeholder="https://your-site.atlassian.net" />
          <input className="input mono" aria-label="Jira email" value={draft.jiraEmail} onChange={(e) => setDraft({ ...draft, jiraEmail: e.target.value })} placeholder="email (default: git config user.email)" />
        </div>
        <TokenField
          id="jiratoken"
          label="Jira API token"
          source={tokens.jira}
          envName="JIRA_API_TOKEN"
          value={jiraToken}
          onChange={setJiraToken}
          forgotten={forget.jira}
          onForget={() => setForget({ ...forget, jira: true })}
        />
        <p className="help">
          Shows your tickets that are not closed.{' '}
          <button type="button" className="link-btn inline" onClick={() => void rp.openExternal('https://id.atlassian.com/manage-profile/security/api-tokens')}>
            Create a token
          </button>
        </p>

        <span className="field-label section-gap">Bitbucket · {sideState(work.bitbucket, !!work.prs)}</span>
        <input className="input mono" aria-label="Bitbucket URL" value={draft.bitbucketUrl} onChange={(e) => setDraft({ ...draft, bitbucketUrl: e.target.value })} placeholder="https://git.example.com" />
        <TokenField
          id="bbtoken"
          label="Bitbucket HTTP access token"
          source={tokens.bitbucket}
          envName="BITBUCKET_API_TOKEN"
          value={bbToken}
          onChange={setBbToken}
          forgotten={forget.bitbucket}
          onForget={() => setForget({ ...forget, bitbucket: true })}
        />
        <p className="help">Your open pull requests and the ones waiting for your review. Tokens are kept encrypted by the system (the keychain on macOS) and never leave this computer except to that server.</p>

        <span className="field-label section-gap">GitHub · {sideState(work.github, !!work.prs)}</span>
        <label className="check">
          <input type="checkbox" checked={draft.github} onChange={(e) => setDraft({ ...draft, github: e.target.checked })} />
          <span>
            Pull requests from GitHub
            <small>Your open pull requests and those waiting for your review, through the GitHub CLI and its own login: install gh and run `gh auth login` once. No token is stored here.</small>
          </span>
        </label>

        <span className="field-label section-gap">Plans and menus</span>
        <label className="field-label" htmlFor="plantools">
          Extra read-only tools for Plans
        </label>
        <textarea
          id="plantools"
          className="input mono area"
          rows={4}
          value={draft.planTools.join('\n')}
          onChange={(e) => setDraft({ ...draft, planTools: e.target.value.split('\n') })}
          placeholder={'mcp__jenkins__get_build\nmcp__jenkins__get_build_log'}
        />
        <p className="help">One MCP tool name per line. A pipeline run may use these on top of files, read-only git, the GitHub CLI's reading commands and Jira/Confluence. Name only tools that read.</p>
        <MenuSkillsField label="Skills under Tickets" value={draft.menuSkills.ticket} onChange={(ticket) => setDraft({ ...draft, menuSkills: { ...draft.menuSkills, ticket } })} />
        <MenuSkillsField label="Skills under PRs" value={draft.menuSkills.pr} onChange={(pr) => setDraft({ ...draft, menuSkills: { ...draft.menuSkills, pr } })} />
        <p className="help">Skill names, separated by commas. A skill you do not have installed is left out.</p>

        <span className="field-label section-gap">General</span>
        <label className="check">
          <input type="checkbox" checked={draft.openAtLogin} onChange={(e) => setDraft({ ...draft, openAtLogin: e.target.checked })} />
          <span>
            Open at login
            <small>So a morning task can start without you. Works for the installed app.</small>
          </span>
        </label>
        <label className="field-label" htmlFor="general">
          Folder for tasks without a project
        </label>
        <input id="general" className="input mono" value={draft.generalFolder} onChange={(e) => setDraft({ ...draft, generalFolder: e.target.value })} />
        <p className="help">A scheduled task that belongs to no project runs here.</p>
        <label className="field-label" htmlFor="vpnhost">
          VPN host
        </label>
        <input id="vpnhost" className="input mono" value={draft.vpnHost} onChange={(e) => setDraft({ ...draft, vpnHost: e.target.value })} placeholder="a host name that only resolves on the VPN" />
        <p className="help">Used to start tasks on your first VPN connection of the day. Leave empty if you have no VPN.</p>
        <div className="form-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => onSave(draft, secrets())}>
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}

function score(skill: Skill, q: string): number {
  if (!q) return 1;
  const name = skill.name.toLowerCase();
  const all = `${skill.invoke} ${skill.description} ${skill.source}`.toLowerCase();
  if (name.startsWith(q)) return 4;
  if (name.includes(q)) return 3;
  if (all.includes(q)) return 2;
  let i = 0;
  for (const c of name) if (c === q[i]) i++;
  return i === q.length ? 1 : 0;
}

export function Palette({
  skills,
  favorites,
  targetLabel,
  onRun,
  onToggleFavorite,
  onClose,
}: {
  skills: Skill[];
  favorites: string[];
  targetLabel: string;
  onRun(invoke: string, submit: boolean): void;
  onToggleFavorite(invoke: string): void;
  onClose(): void;
}) {
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  /** With no query: favourites first, then every source in its own group. With a query: best matches. */
  const sections = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (query) {
      const items = skills
        .map((s) => ({ s, score: score(s, query) + (favorites.includes(s.invoke) ? 0.5 : 0) }))
        .filter((r) => r.score > 0.5)
        .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name))
        .slice(0, 80)
        .map((r) => r.s);
      return [{ title: '', items }];
    }
    const favs = favorites.map((f) => skills.find((s) => s.invoke === f)).filter((s): s is Skill => !!s);
    const sources = [...new Set(skills.map((s) => s.source))].sort((a, b) => (a === 'personal' ? -1 : b === 'personal' ? 1 : a.localeCompare(b)));
    return [
      ...(favs.length ? [{ title: 'Favourites', items: favs }] : []),
      ...sources.map((src) => ({
        title: src === 'personal' ? 'Your skills' : src,
        items: skills.filter((s) => s.source === src && !favorites.includes(s.invoke)).sort((a, b) => a.name.localeCompare(b.name)),
      })),
    ].filter((sec) => sec.items.length);
  }, [skills, q, favorites]);
  const results = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  useEffect(() => setIndex(0), [q]);
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && results[index]) {
      e.preventDefault();
      onRun(results[index].invoke, true);
    } else if (e.key === 'Tab' && results[index]) {
      e.preventDefault();
      onRun(`${results[index].invoke} `, false);
    } else if (e.key === 'Escape') {
      onClose();
    }
  };
  return (
    <div className="overlay top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Run a skill">
        <div className="palette-input">
          <Search />
          <label htmlFor="pq" className="sr-only">
            Run a skill
          </label>
          <input id="pq" autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Run a skill…" />
          <span className="palette-target">{targetLabel}</span>
        </div>
        <div className="palette-list" ref={list}>
          {results.length === 0 && <div className="palette-empty">No matching skill.</div>}
          {sections.map((sec) => (
            <div key={sec.title || 'results'}>
              {sec.title && <div className="palette-section">{sec.title}</div>}
              {sec.items.map((s) => {
                const i = results.indexOf(s);
                const fav = favorites.includes(s.invoke);
                return (
                  <div key={s.invoke} className="palette-row" data-active={i === index} onMouseEnter={() => setIndex(i)}>
                    <button className="palette-main" onClick={() => onRun(s.invoke, true)}>
                      <span className="palette-name">{s.invoke}</span>
                      <span className="palette-desc">{s.description}</span>
                    </button>
                    <button className="icon-btn small" aria-label={fav ? 'Remove from favourites' : 'Add to favourites'} title={fav ? 'Remove from favourites' : 'Add to favourites'} onClick={() => onToggleFavorite(s.invoke)}>
                      <Star filled={fav} />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <span>
            <kbd>↵</kbd> run
          </span>
          <span>
            <kbd>tab</kbd> type only
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}

export interface MenuItem {
  label: string;
  danger?: boolean;
  onClick(): void;
}

/** A row of colours at the top of a menu. */
export interface MenuColors {
  options: string[];
  current: string;
  onPick(color: string): void;
}

export function ContextMenu({ x, y, items, colors, onClose }: { x: number; y: number; items: MenuItem[]; colors?: MenuColors; onClose(): void }) {
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
    };
  }, [onClose]);
  return (
    <div className="menu" style={{ left: Math.min(x, window.innerWidth - 240), top: Math.min(y, window.innerHeight - items.length * 40 - (colors ? 60 : 16)) }} onMouseDown={(e) => e.stopPropagation()}>
      {colors && (
        <div className="swatches" role="group" aria-label="Colour">
          {colors.options.map((c) => (
            <button
              key={c}
              className={`swatch${c === colors.current ? ' on' : ''}`}
              style={{ background: c }}
              aria-label={`Colour ${c}`}
              aria-pressed={c === colors.current}
              onClick={() => {
                onClose();
                colors.onPick(c);
              }}
            />
          ))}
        </div>
      )}
      {items.map((item) => (
        <button
          key={item.label}
          className={`menu-item${item.danger ? ' danger' : ''}`}
          onClick={() => {
            onClose();
            item.onClick();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error';
  action?: { label: string; run(): void };
}

/** Short confirmations at the bottom of the window: every action that is not visible by itself says what it did. */
export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss(id: number): void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                t.action!.run();
                onDismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="icon-btn small" aria-label="Dismiss" onClick={() => onDismiss(t.id)}>
            <Close size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** A comma-separated list of skill names; stored as a list without blanks. */
function MenuSkillsField({ label, value, onChange }: { label: string; value: string[]; onChange(names: string[]): void }) {
  const [text, setText] = useState(value.join(', '));
  return (
    <>
      <label className="field-label">{label}</label>
      <input
        className="input mono"
        aria-label={label}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value.split(',').map((n) => n.trim()).filter(Boolean));
        }}
        placeholder="skill-name, other-skill"
      />
    </>
  );
}
