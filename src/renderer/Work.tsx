import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AppState, Skill, WorkPr, WorkState, WorkTicket } from '../shared/types';
import { Caret, External, PipelineIcon, PrIcon, Refresh, TicketIcon } from './Icons';
import { rp, timeAgo } from './rp';

// ---- skills the menus offer -------------------------------------------------------------------

/** The installed skills with these names, in this order; a personal one wins over a plugin's. */
export function pickSkills(skills: Skill[], names: string[]): Skill[] {
  return names
    .map((n) => skills.filter((s) => s.name === n).sort((a, b) => (a.source === 'personal' ? -1 : b.source === 'personal' ? 1 : 0))[0])
    .filter((s): s is Skill => !!s);
}

// ---- a toolbar button with a menu under it ------------------------------------------------------

export function MenuButton({ icon, label, count, countKind = 'grey', title, children }: { icon: ReactNode; label: string; count?: number; countKind?: 'red' | 'blue' | 'grey'; title?: string; children(close: () => void): ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={`tool${open ? ' on' : ''}`} aria-expanded={open} aria-haspopup="menu" title={title} onClick={() => setOpen((o) => !o)}>
        {icon}
        <span className="tool-label">{label}</span>
        {!!count && <span className={`count ${countKind}`}>{count}</span>}
        <Caret />
      </button>
      {open && (
        <div className="dropdown" role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function SkillItems({ skills, onRun, close }: { skills: Skill[]; onRun(invoke: string): void; close(): void }) {
  if (!skills.length) return null;
  return (
    <>
      <div className="dropdown-section">Skills</div>
      {skills.map((s) => (
        <button
          key={s.invoke}
          className="dropdown-item"
          role="menuitem"
          onClick={() => {
            close();
            onRun(s.invoke);
          }}
        >
          <span className="dropdown-name mono">{s.invoke}</span>
          <span className="dropdown-desc">{s.description}</span>
        </button>
      ))}
    </>
  );
}

/** What a list from Jira or Bitbucket says when it has nothing to show, and why. */
function Missing({ what, side, onSettings }: { what: string; side: WorkState['jira']; onSettings(): void }) {
  if (!side.configured) {
    return (
      <div className="dropdown-empty">
        Not connected.{' '}
        <button className="link-btn inline" onClick={onSettings}>
          Connect in Settings
        </button>
      </div>
    );
  }
  if (side.error) return <div className={`dropdown-empty${isOffline(side) ? '' : ' error-text'}`}>{isOffline(side) ? side.error : `Could not load ${what}: ${side.error}`}</div>;
  return <div className="dropdown-empty">Loading…</div>;
}

/** The server did not answer (off the VPN): not an error to fix, the lists come back by themselves. */
export function isOffline(side: WorkState['jira']): boolean {
  return side.error.startsWith('not reachable');
}

/** Bitbucket and GitHub as one source of pull requests: connected when either is, with both errors. */
export function prSide(work: WorkState): WorkState['jira'] {
  return {
    configured: work.bitbucket.configured || work.github.configured,
    error: [work.bitbucket.error, work.github.error].filter(Boolean).join('; '),
  };
}

/** Above a list that was loaded before the server stopped answering. */
function StaleNote({ side }: { side: WorkState['jira'] }) {
  return isOffline(side) ? <div className="dropdown-empty">{side.error.split('. ')[0]}; showing the last list.</div> : null;
}

// ---- tickets ------------------------------------------------------------------------------------

export function statusClass(status: string): string {
  const s = status.toLowerCase();
  if (s.includes('progress')) return 'st-progress';
  if (s.includes('ready')) return 'st-ready';
  return 'st-other';
}

function TicketRow({ t, onOpen, sessionLabel, onResearch }: { t: WorkTicket; onOpen(): void; sessionLabel: string; onResearch?(): void }) {
  return (
    <div className="work-row">
      <button className="work-main" onClick={onOpen} title={sessionLabel === 'Open' ? 'Open its session' : 'Start a session for this ticket'}>
        <span className="work-text">
          <span className="work-key mono">{t.key}</span>
          <span className="work-title">{t.summary}</span>
        </span>
        <span className={`status-pill ${statusClass(t.status)}`}>{t.status}</span>
        <span className="row-action">{sessionLabel}</span>
      </button>
      {onResearch && (
        <button className="icon-btn small" aria-label={`Research ${t.key}`} title="Research: Claude reads the ticket and the code and writes a plan" onClick={onResearch}>
          <PipelineIcon size={14} />
        </button>
      )}
      <button className="icon-btn small" aria-label={`Open ${t.key} in Jira`} title="Open in Jira" onClick={() => void rp.openExternal(t.url)}>
        <External />
      </button>
    </div>
  );
}

export function TicketsMenu({
  state,
  skills,
  onTicket,
  onResearch,
  hasSession,
  onRunSkill,
  onSettings,
}: {
  state: AppState;
  skills: Skill[];
  onTicket(t: WorkTicket): void;
  onResearch(t: WorkTicket): void;
  hasSession(key: string): boolean;
  onRunSkill(invoke: string): void;
  onSettings(): void;
}) {
  const tickets = state.work.tickets;
  return (
    <MenuButton icon={<TicketIcon />} label="Tickets" count={tickets?.length} title="Your Jira tickets that are not closed">
      {(close) => (
        <>
          <div className="dropdown-section">
            Assigned to you · not closed
            <RefreshButton work={state.work} />
          </div>
          {tickets !== null && <StaleNote side={state.work.jira} />}
          {tickets === null ? (
            <Missing what="tickets" side={state.work.jira} onSettings={() => (close(), onSettings())} />
          ) : tickets.length === 0 ? (
            <div className="dropdown-empty">No open tickets.</div>
          ) : (
            tickets.map((t) => <TicketRow key={t.key} t={t} sessionLabel={hasSession(t.key) ? 'Open' : 'Start'} onOpen={() => (close(), onTicket(t))} onResearch={() => (close(), onResearch(t))} />)
          )}
          <SkillItems skills={pickSkills(skills, state.settings.menuSkills.ticket)} onRun={onRunSkill} close={close} />
        </>
      )}
    </MenuButton>
  );
}

// ---- pull requests --------------------------------------------------------------------------------

/** Approvals as dots, then the build and anything that blocks the merge. */
export function PrState({ pr }: { pr: WorkPr }) {
  return (
    <span className="pr-state">
      <span className="approvals" title={`${pr.approvals} of ${pr.reviewers} approved`}>
        {Array.from({ length: Math.min(pr.reviewers, 6) }, (_, i) => (
          <span key={i} className={`appr${i < pr.approvals ? ' on' : ''}`} />
        ))}
        <span className="appr-text">
          {pr.approvals}/{pr.reviewers}
        </span>
      </span>
      {pr.build !== 'none' && <span className={`build b-${pr.build}`} title={`Build: ${pr.build === 'ok' ? 'green' : pr.build === 'failed' ? 'red' : 'running'}`} />}
      {pr.needsWork && <span className="status-pill st-bad">needs work</span>}
      {pr.conflicted && <span className="status-pill st-bad">conflict</span>}
      {pr.openTasks > 0 && <span className="status-pill st-other">{pr.openTasks} tasks</span>}
    </span>
  );
}

function PrRow({ pr, review }: { pr: WorkPr; review?: boolean }) {
  return (
    <div className="work-row">
      <button className="work-main" onClick={() => void rp.openExternal(pr.url)} title="Open in Bitbucket">
        <span className="work-text">
          <span className="work-key mono">
            #{pr.id} <span className="muted">{pr.repo.split('/')[1]}</span>
            {pr.ticket && <span className="muted"> · {pr.ticket}</span>}
          </span>
          <span className="work-title">{review ? `${pr.author}: ${pr.title}` : pr.title}</span>
        </span>
        {review && pr.myStatus === 'unapproved' && <span className="status-pill st-ready">to review</span>}
        {review && pr.myStatus === 'needs-work' && <span className="status-pill st-bad">you: needs work</span>}
        {review && pr.myStatus === 'approved' && <span className="status-pill st-ok">approved</span>}
        <PrState pr={pr} />
      </button>
    </div>
  );
}

/** PRs that wait for the user's review. */
export function toReview(work: WorkState): WorkPr[] {
  return (work.reviews ?? []).filter((p) => p.myStatus === 'unapproved');
}

export function PrsMenu({ state, skills, onRunSkill, onSettings }: { state: AppState; skills: Skill[]; onRunSkill(invoke: string): void; onSettings(): void }) {
  const { prs, reviews } = state.work;
  const waiting = toReview(state.work).length;
  return (
    <MenuButton icon={<PrIcon />} label="PRs" count={waiting} countKind="blue" title="Your pull requests, and those waiting for your review">
      {(close) => (
        <>
          <div className="dropdown-section">
            Yours
            <RefreshButton work={state.work} />
          </div>
          {prs !== null && <StaleNote side={prSide(state.work)} />}
          {prs === null ? <Missing what="pull requests" side={prSide(state.work)} onSettings={() => (close(), onSettings())} /> : prs.length === 0 ? <div className="dropdown-empty">No open pull requests.</div> : prs.map((p) => <PrRow key={`${p.repo}#${p.id}`} pr={p} />)}
          {reviews !== null && (
            <>
              <div className="dropdown-section">To review</div>
              {reviews.length === 0 ? <div className="dropdown-empty">Nothing waits for your review.</div> : reviews.map((p) => <PrRow key={`${p.repo}#${p.id}`} pr={p} review />)}
            </>
          )}
          <SkillItems skills={pickSkills(skills, state.settings.menuSkills.pr)} onRun={onRunSkill} close={close} />
        </>
      )}
    </MenuButton>
  );
}

export function RefreshButton({ work }: { work: WorkState }) {
  return (
    <button className="icon-btn small" aria-label="Load again" title={work.updatedAt ? `Loaded ${timeAgo(work.updatedAt)} · load again` : 'Load again'} disabled={work.loading} onClick={() => void rp.refreshWork()}>
      <span className={work.loading ? 'spin' : ''} style={{ display: 'inline-flex' }}>
        <Refresh size={13} />
      </span>
    </button>
  );
}

// ---- Today cards ------------------------------------------------------------------------------------

export function TicketsCard({ state, onTicket, onResearch, hasSession, onSettings }: { state: AppState; onTicket(t: WorkTicket): void; onResearch(t: WorkTicket): void; hasSession(key: string): boolean; onSettings(): void }) {
  const tickets = state.work.tickets;
  return (
    <section className="card">
      <div className="card-head">
        <TicketIcon />
        <h2>My tickets</h2>
        <span className="muted">{tickets?.length ?? ''}</span>
      </div>
      {tickets === null ? (
        <CardMissing side={state.work.jira} what="tickets" onSettings={onSettings} />
      ) : tickets.length === 0 ? (
        <p className="card-empty">No open tickets.</p>
      ) : (
        <ul>
          {tickets.map((t) => (
            <li key={t.key} className="today-row">
              <TicketRow t={t} sessionLabel={hasSession(t.key) ? 'Open' : 'Start'} onOpen={() => onTicket(t)} onResearch={() => onResearch(t)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PrsCard({ state, review, onSettings }: { state: AppState; review?: boolean; onSettings(): void }) {
  const list = review ? state.work.reviews : state.work.prs;
  const shown = review && list ? list.filter((p) => p.myStatus !== 'approved') : list;
  return (
    <section className="card">
      <div className="card-head">
        <PrIcon />
        <h2>{review ? 'To review' : 'My pull requests'}</h2>
        <span className="muted">{shown?.length ?? ''}</span>
      </div>
      {shown === null ? (
        <CardMissing side={prSide(state.work)} what="pull requests" onSettings={onSettings} />
      ) : shown.length === 0 ? (
        <p className="card-empty">{review ? 'Nothing waits for your review.' : 'No open pull requests.'}</p>
      ) : (
        <ul>
          {shown.map((p) => (
            <li key={`${p.repo}#${p.id}`} className="today-row">
              <PrRow pr={p} review={review} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CardMissing({ side, what, onSettings }: { side: WorkState['jira']; what: string; onSettings(): void }) {
  if (!side.configured) {
    return (
      <p className="card-empty">
        Not connected.{' '}
        <button className="link-btn inline" onClick={onSettings}>
          Connect in Settings
        </button>
      </p>
    );
  }
  if (side.error) return <p className={`card-empty${isOffline(side) ? '' : ' error-text'}`}>{isOffline(side) ? side.error : `Could not load ${what}: ${side.error}`}</p>;
  return <p className="card-empty">Loading…</p>;
}
