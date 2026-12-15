import { FILE_MANAGER, isWindows, kbd } from './platform';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NO_PROJECT, type AppState, type Project, type Routine, type SessionView, type Settings, type Skill, type Trigger, type WorkState, type WorkTicket } from '../shared/types';
import { Branch, ClaudeIcon, Clock, Folder, Logo, Panel, Play, Plus, PrIcon, Restart, SplitIcon, StatusIcon, STATUS_COLOR, STATUS_LABEL, Trash } from './Icons';
import { BackgroundSuffix, branchTicket, displayTicket, statusText } from './Rail';
import { rp, shortPath, timeAgo } from './rp';
import { prSide, PrsCard, PrState, statusClass, TicketsCard } from './Work';
import { Modal } from './Dialogs';

// ---- Session header and git panel --------------------------------------------------------------

/** A project's name with its colour, wherever a session says where it belongs. */
export function ProjectTag({ project }: { project: Project }) {
  return (
    <span className="proj" style={{ ['--pc' as string]: project.color }}>
      <span className="proj-dot" />
      {project.name}
    </span>
  );
}

export function SessionHeader({
  session,
  project,
  work,
  gitOpen,
  onToggleGit,
  onRename,
  onStartClaude,
  splitOpen,
  onSplit,
}: {
  session: SessionView;
  project: Project | undefined;
  work: WorkState;
  splitOpen: boolean;
  /** The split menu, at the button. */
  onSplit(x: number, y: number): void;
  gitOpen: boolean;
  onToggleGit(): void;
  onRename(title: string, ticket: string, ticketOff: boolean): void;
  onStartClaude(): void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(session.title);
  const t = displayTicket(session);
  // The field shows the ticket as seen, also one read from the branch; emptying it means none.
  const [ticket, setTicket] = useState(t);
  useEffect(() => {
    setTitle(session.title);
    setTicket(t);
    setEditing(false);
  }, [session.id, session.title, t]);
  const jira = t ? work.tickets?.find((x) => x.key === t) : undefined;
  const branch = session.workBranch || session.gitBranch;
  const pr = branch ? work.prs?.find((p) => p.branch === branch) : undefined;
  return (
    <div className="session-head">
      <StatusIcon status={session.status} unseen={session.unseen} restored={session.restored} />
      {editing ? (
        <form
          className="rename"
          onSubmit={(e) => {
            e.preventDefault();
            const key = ticket.trim().toUpperCase();
            const fromBranch = branchTicket(session);
            // Left as the branch says: keep following the branch. Emptied: no ticket at all.
            if (!session.ticket && key && key === fromBranch) onRename(title, '', false);
            else onRename(title, key, !key && !!fromBranch);
            setEditing(false);
          }}
        >
          <input className="input mono small" value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="Ticket" aria-label="Ticket" />
          <input
            className="input small"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={session.displayTitle}
            aria-label="Title"
            onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
          />
          <button className="btn primary small" type="submit">
            Save
          </button>
        </form>
      ) : (
        <button className="head-title" onDoubleClick={() => setEditing(true)} title="Double-click to rename. Leave the title empty to let Claude name it.">
          {t && <span className="ticket big">{t}</span>}
          <span className="head-name">{session.displayTitle}</span>
        </button>
      )}
      <span className="head-status" style={{ color: session.unseen ? 'var(--green)' : STATUS_COLOR[session.status] }}>
        {session.unseen ? 'done' : session.restored ? 'restored' : STATUS_LABEL[session.status]}
        <BackgroundSuffix s={session} />
        {session.queued > 0 && ` · routine, ${session.queued} to go`}
      </span>
      {jira && (
        <button className={`status-pill ${statusClass(jira.status)}`} title={`${jira.key}: ${jira.summary} · open in Jira`} onClick={() => void rp.openExternal(jira.url)}>
          {jira.status}
        </button>
      )}
      {session.workPath && (
        <button className="chip branch wt" title={`Claude works in the worktree ${session.workPath}, on ${session.workBranch} · show in ${FILE_MANAGER}`} onClick={() => void rp.openPath(session.workPath)}>
          <Branch size={13} />
          <span className="wt-tag">{session.workPath.split('/').pop()}</span>
          <span className="branch-name">{session.workBranch}</span>
        </button>
      )}
      {!session.workPath && session.gitBranch && (
        <span className={`chip branch${session.gitWorktree ? ' wt' : ''}`} title={session.gitWorktree ? `Worktree on ${session.gitBranch}` : `Branch ${session.gitBranch}`}>
          <Branch size={13} />
          <span className="branch-name">{session.gitBranch}</span>
          {session.gitWorktree && <span className="wt-tag">worktree</span>}
        </span>
      )}
      {pr && (
        <button className="chip pr" title={`PR #${pr.id}: ${pr.title} · open in Bitbucket`} onClick={() => void rp.openExternal(pr.url)}>
          <PrIcon size={13} /> #{pr.id}
          <PrState pr={pr} />
        </button>
      )}
      <span className="grow" />
      {project && <ProjectTag project={project} />}
      {session.status === 'shell' && (
        <button className="btn small" onClick={onStartClaude} title="Runs claude in this terminal">
          <ClaudeIcon size={14} /> Start Claude
        </button>
      )}
      {session.status === 'exited' && (
        <button className="btn small" onClick={() => void rp.restart(session.id)}>
          <Restart size={14} /> Reopen
        </button>
      )}
      <button className="chip folder" onClick={() => void rp.openPath(session.cwd)} title={`${session.cwd} · show in ${FILE_MANAGER}`}>
        <Folder size={14} /> <span className="chip-text">{shortPath(session.cwd).split('/').slice(-2).join('/')}</span>
      </button>
      <button
        className={`icon-btn${splitOpen ? ' active' : ''}`}
        aria-label="Split"
        title="Split: a terminal here, or another session, on the right"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onSplit(r.left - 200, r.bottom + 6);
        }}
      >
        <SplitIcon />
      </button>
      <button className={`icon-btn${gitOpen ? ' active' : ''}`} aria-label="Git panel" aria-pressed={gitOpen} title={`Git panel (${kbd('B')})`} onClick={onToggleGit}>
        <Panel />
      </button>
    </div>
  );
}

// ---- Today ------------------------------------------------------------------------------------

/** The Working card's icon when nothing works: the spinner's ring, standing still. */
function WorkingIdle() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="var(--dim)" strokeWidth="2" opacity="0.6" />
    </svg>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function Row({ s, project, onOpen, action }: { s: SessionView; project: Project | undefined; onOpen(): void; action?: string }) {
  const t = displayTicket(s);
  return (
    <li className="today-row">
      <button className="today-open" onClick={onOpen}>
        <StatusIcon status={s.status} unseen={s.unseen} restored={s.restored} />
        {/* Title and its ticket on one line; state, background work, time and project below. */}
        <span className="today-text">
          <span className="today-head">
            <span className="today-title">{s.displayTitle}</span>
            {t && <span className="ticket">{t}</span>}
          </span>
          <span className="today-sub">
            <span className="today-when">
              {statusText(s)}
              <BackgroundSuffix s={s} /> · {timeAgo(s.lastUsedAt)}
            </span>
            {project && <ProjectTag project={project} />}
          </span>
        </span>
        {action && <span className="row-action">{action}</span>}
      </button>
    </li>
  );
}

export function TodayView({
  state,
  running,
  onOpen,
  onNewSession,
  onRunRoutine,
  onTicket,
  onResearch,
  hasSession,
  onSettings,
}: {
  state: AppState;
  running: string;
  onOpen(id: string): void;
  onNewSession(): void;
  onRunRoutine(id: string): void;
  onTicket(t: WorkTicket): void;
  onResearch(t: WorkTicket): void;
  hasSession(key: string): boolean;
  onSettings(): void;
}) {
  const needs = state.sessions.filter((s) => s.status === 'blocked' || s.unseen);
  // Work goes on while Claude works, or while subagents it started still run (Claude itself waits
  // and shows so, "ready · 2 agents"); what needs the user is listed there instead.
  const working = state.sessions.filter((s) => !needs.includes(s) && (s.status === 'working' || !!s.background?.agents.length));
  const resting = state.sessions
    .filter((s) => !needs.includes(s) && !working.includes(s))
    .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
    .slice(0, 8);
  const todayRuns = state.runs.filter((r) => new Date(r.startedAt).toDateString() === new Date().toDateString());
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  /** The project a session is in; nothing for the run of a task without one. */
  const projectOf = (s: SessionView) => state.projects.find((p) => p.id === s.projectId);
  return (
    <div className="page">
      <div className="page-inner">
        <div className="hero">
          <div>
            <h1>{greeting()}</h1>
            <p className="muted">
              {date} · {needs.length ? `${needs.length} ${needs.length === 1 ? 'needs' : 'need'} you` : 'nothing needs you'}
            </p>
          </div>
          <button className="btn primary" onClick={onNewSession}>
            <Plus /> New session
          </button>
        </div>

        {state.settings.routines.length > 0 && (
          <section className="strip" aria-label="Scheduled tasks">
            {state.settings.routines.map((r) => {
              const run = todayRuns.filter((x) => x.routineId === r.id).pop();
              const session = run && state.sessions.find((s) => s.id === run.sessionId);
              return (
                <div className="strip-item" key={r.id}>
                  {session ? <StatusIcon status={session.status} unseen={session.unseen} /> : <Clock />}
                  <button className="strip-name" onClick={() => session && onOpen(session.id)} disabled={!session} title={session ? "Open today's run" : undefined}>
                    {r.name}
                  </button>
                  <span className="muted small-text">
                    {run
                      ? new Date(run.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
                      : r.trigger === 'manual'
                        ? 'manual'
                        : !r.enabled
                          ? 'off'
                          : r.trigger === 'vpn'
                            ? `from ${r.time}, on VPN`
                            : r.time}
                  </span>
                  <button className="icon-btn small" aria-label={`Run ${r.name} now`} title="Run now" disabled={running === r.id} onClick={() => onRunRoutine(r.id)}>
                    <Play />
                  </button>
                </div>
              );
            })}
          </section>
        )}

        {/* Three columns that each grow on their own: a long list pushes down only what is under it. */}
        <div className="cards">
          <div className="card-col">
          <section className="card">
            <div className="card-head">
              <StatusIcon status="blocked" />
              <h2>Needs you</h2>
              {needs.length > 0 ? <span className="count red">{needs.length}</span> : <span className="muted">0</span>}
            </div>
            {needs.length === 0 ? (
              <p className="card-empty">All caught up.</p>
            ) : (
              <ul>
                {needs.map((s) => (
                  <Row key={s.id} s={s} project={projectOf(s)} onOpen={() => onOpen(s.id)} action={s.status === 'blocked' ? 'Answer' : 'Review'} />
                ))}
              </ul>
            )}
          </section>
          {prSide(state.work).configured && <PrsCard state={state} review onSettings={onSettings} />}
          </div>
          <div className="card-col">
          {state.work.jira.configured && <TicketsCard state={state} onTicket={onTicket} onResearch={onResearch} hasSession={hasSession} onSettings={onSettings} />}
          <section className="card">
            <div className="card-head">
              {/* Spins only while something works. */}
              {working.length ? <StatusIcon status="working" /> : <WorkingIdle />}
              <h2>Working</h2>
              <span className="muted">{working.length}</span>
            </div>
            {working.length === 0 ? (
              <p className="card-empty">Nothing is working right now.</p>
            ) : (
              <ul>
                {working.map((s) => (
                  <Row key={s.id} s={s} project={projectOf(s)} onOpen={() => onOpen(s.id)} />
                ))}
              </ul>
            )}
          </section>
          </div>
          <div className="card-col">
          {prSide(state.work).configured && <PrsCard state={state} onSettings={onSettings} />}
          <section className="card">
            <div className="card-head">
              <StatusIcon status="shell" />
              <h2>Recent</h2>
              <span className="muted">{resting.length}</span>
            </div>
            {resting.length === 0 ? (
              <p className="card-empty">No sessions yet.</p>
            ) : (
              <ul>
                {resting.map((s) => (
                  <Row key={s.id} s={s} project={projectOf(s)} onOpen={() => onOpen(s.id)} />
                ))}
              </ul>
            )}
          </section>
          </div>
        </div>
        <ConnectStrip work={state.work} onSettings={onSettings} />
      </div>
    </div>
  );
}

/** Under the cards: what a connector would add, for each one not set up yet. Gone once all are. */
function ConnectStrip({ work, onSettings }: { work: AppState['work']; onSettings(): void }) {
  const offers = [
    !work.jira.configured && { key: 'jira', title: 'Connect Jira', text: 'to see your open tickets here and start a session for one in a click.' },
    !prSide(work).configured && { key: 'prs', title: 'Connect GitHub or Bitbucket', text: 'to see your pull requests, the ones waiting for your review, and their builds.' },
  ].filter((o): o is { key: string; title: string; text: string } => !!o);
  if (!offers.length) return null;
  return (
    <section className="connect-strip" aria-label="Connectors">
      {offers.map((o) => (
        <button key={o.key} className="connect-offer" onClick={onSettings}>
          <span className="connect-plus" aria-hidden>
            +
          </span>
          <span>
            <b>{o.title}</b> {o.text}
          </span>
          <span className="connect-go">Settings</span>
        </button>
      ))}
    </section>
  );
}

// ---- Scheduled tasks --------------------------------------------------------------------------

const TRIGGERS: { id: Trigger; title: string; text: string }[] = [
  { id: 'time', title: 'At a set time', text: `If the app was closed or the ${isWindows ? "PC" : "Mac"} asleep then, it starts as soon as it is back.` },
  { id: 'vpn', title: 'First VPN connection of the day', text: 'From the set time on: starts as soon as you connect.' },
  { id: 'manual', title: 'By hand only', text: 'Starts only with Run now.' },
];

/** True for a task that was set after its time today: it waits for the next day. */
function startsTomorrow(r: Routine | undefined): boolean {
  if (!r || !r.armedAt) return false;
  const [h, m] = r.time.split(':').map(Number);
  const due = new Date();
  due.setHours(h || 0, m || 0, 0, 0);
  return new Date(r.armedAt) > due && new Date(r.armedAt).toDateString() === new Date().toDateString();
}

function when(r: Routine): string {
  if (r.trigger === 'manual') return 'manual';
  if (!r.enabled) return 'off';
  return `${r.weekdaysOnly ? 'weekdays' : 'every day'} · ${r.time}${r.trigger === 'vpn' ? ' · VPN' : ''}`;
}

export function RoutinesView({
  state,
  skills,
  running,
  focusId,
  onSave,
  onRun,
  onOpenSession,
}: {
  state: AppState;
  skills: Skill[];
  running: string;
  /** The task to show; empty shows the first. */
  focusId: string;
  onSave(settings: Settings): Promise<void>;
  onRun(id: string): void;
  onOpenSession(id: string): void;
}) {
  // The editor works on its own copy and saves a moment after the last keystroke: typing a long
  // prompt must not wait for a round trip to the main process on every key.
  const [routines, setRoutines] = useState(state.settings.routines);
  const [selected, setSelected] = useState((focusId && routines.some((r) => r.id === focusId) ? focusId : routines[0]?.id) ?? '');
  // Clicking another task in the sidebar while Scheduled is open shows that one.
  useEffect(() => {
    if (focusId && routines.some((r) => r.id === focusId)) setSelected(focusId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);
  const pending = useRef<Routine[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settings = useRef(state.settings);
  settings.current = state.settings;

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    await onSave({ ...settings.current, routines: next });
  }, [onSave]);
  useEffect(() => () => void flush(), [flush]);

  const commit = (next: Routine[], now = false) => {
    setRoutines(next);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    if (now) void flush();
    else timer.current = setTimeout(() => void flush(), 400);
  };

  const routine = routines.find((r) => r.id === selected) ?? routines[0];
  const update = (change: Partial<Routine>, now = false) => {
    if (!routine) return;
    commit(routines.map((r) => (r.id === routine.id ? { ...r, ...change } : r)), now);
  };
  const add = () => {
    const id = `r-${Date.now().toString(36)}`;
    const fresh: Routine = { id, name: 'New task', description: '', projectId: NO_PROJECT, instructions: '', steps: [], trigger: 'manual', time: '09:00', weekdaysOnly: true, enabled: true, armedAt: '' };
    commit([...routines, fresh], true);
    setSelected(id);
  };
  const [confirmRemove, setConfirmRemove] = useState(false);
  /** The step whose removal waits for a yes. */
  const [confirmStep, setConfirmStep] = useState<number | null>(null);
  const remove = () => {
    if (!routine) return;
    commit(routines.filter((r) => r.id !== routine.id), true);
    setSelected(routines.find((r) => r.id !== routine.id)?.id ?? '');
    setConfirmRemove(false);
  };
  const run = async () => {
    if (!routine) return;
    await flush();
    onRun(routine.id);
  };
  const runs = routine ? state.runs.filter((r) => r.routineId === routine.id && r.sessionId).slice(-8).reverse() : [];
  const empty = routine ? !routine.instructions.trim() && !routine.steps.some((s) => s.trim()) : true;
  const isRunning = routine ? running === routine.id : false;
  return (
    <div className="routines">
      <div className="routine-list">
        <div className="rail-head">
          <span>Scheduled tasks</span>
          <button className="icon-btn small" aria-label="New task" title="New task" onClick={add}>
            <Plus size={14} />
          </button>
        </div>
        {routines.map((r) => (
          <button key={r.id} className={`routine-item${routine?.id === r.id ? ' on' : ''}`} onClick={() => setSelected(r.id)}>
            <Clock size={18} />
            <span className="session-text">
              <span className="session-title">{r.name}</span>
              <span className="session-sub">{when(r)}</span>
            </span>
          </button>
        ))}
      </div>

      {routine ? (
        <div className="page" key={routine.id}>
          <div className="page-inner narrow">
            <div className="hero">
              <div className="grow">
                <input className="title-input" value={routine.name} onChange={(e) => update({ name: e.target.value })} aria-label="Task name" />
                <input className="desc-input" value={routine.description} onChange={(e) => update({ description: e.target.value })} aria-label="Description" placeholder="Description (optional)" />
              </div>
              {/* On/off decides whether the task starts by itself; a task run by hand only has nothing to switch. */}
              {routine.trigger !== 'manual' && (
                <button className="switch" role="switch" aria-checked={routine.enabled} onClick={() => update({ enabled: !routine.enabled }, true)} title={routine.enabled ? 'Starts by itself on its trigger' : 'Does not start by itself; Run now still works'}>
                  <span className="switch-track">
                    <span className="switch-knob" />
                  </span>
                  {routine.enabled ? 'On' : 'Off'}
                </button>
              )}
              <button className="btn primary" onClick={() => void run()} disabled={isRunning || empty} title={empty ? 'Write instructions or add a step first' : 'Starts a new session with this task'}>
                <Play /> {isRunning ? 'Starting…' : 'Run now'}
              </button>
            </div>

            <section className="section">
              <h2 className="section-title">Instructions</h2>
              <textarea
                className="input area tall"
                rows={8}
                value={routine.instructions}
                onChange={(e) => update({ instructions: e.target.value })}
                aria-label="Instructions"
                placeholder="What Claude should do, in your own words. As long as you need."
              />
            </section>

            <section className="section">
              <h2 className="section-title">Then run</h2>
              <p className="muted small-text">Optional skills or messages, sent one after another when Claude has finished the one before.</p>
              <datalist id="skill-list">
                {skills.map((s) => (
                  <option key={s.invoke} value={s.invoke}>
                    {s.description}
                  </option>
                ))}
              </datalist>
              {routine.steps.length > 0 && (
                <ol className="steps">
                  {routine.steps.map((step, i) => (
                    <li key={i} className="step">
                      <span className="step-no">{i + 1}</span>
                      <input
                        className="input mono"
                        list="skill-list"
                        value={step}
                        placeholder="/review"
                        aria-label={`Step ${i + 1}`}
                        onChange={(e) => update({ steps: routine.steps.map((s, j) => (j === i ? e.target.value : s)) })}
                      />
                      <button
                        className="icon-btn small"
                        aria-label={`Remove step ${i + 1}`}
                        title="Remove"
                        onClick={() => {
                          // An empty step goes at once; one with text is asked about first.
                          if (!step.trim()) update({ steps: routine.steps.filter((_, j) => j !== i) });
                          else setConfirmStep(i);
                        }}
                      >
                        <Trash />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <button className="btn ghost small start" onClick={() => update({ steps: [...routine.steps, ''] })}>
                <Plus size={14} /> Add step
              </button>
            </section>

            <section className="section">
              <h2 className="section-title">Where</h2>
              <select className="input" value={routine.projectId} onChange={(e) => update({ projectId: e.target.value }, true)} aria-label="Where">
                <option value={NO_PROJECT}>No project · {shortPath(state.settings.generalFolder)}</option>
                {state.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </section>

            <section className="section">
              <h2 className="section-title">Trigger</h2>
              <div className="options">
                {TRIGGERS.map((t) => (
                  <label key={t.id} className={`option${routine.trigger === t.id ? ' on' : ''}`}>
                    <input type="radio" name="trigger" checked={routine.trigger === t.id} onChange={() => update({ trigger: t.id }, true)} />
                    <span>
                      <span className="option-title">{t.title}</span>
                      <span className="option-text">{t.text}</span>
                    </span>
                  </label>
                ))}
              </div>
              {routine.trigger !== 'manual' && (
                <div className="time-row">
                  <label className="field-label" htmlFor="rtime">
                    {routine.trigger === 'vpn' ? 'Not before' : 'Time'}
                  </label>
                  <input id="rtime" type="time" className="input time" value={routine.time} onChange={(e) => update({ time: e.target.value }, true)} />
                  <label className="check inline">
                    <input type="checkbox" checked={routine.weekdaysOnly} onChange={(e) => update({ weekdaysOnly: e.target.checked }, true)} />
                    <span>Weekdays only</span>
                  </label>
                </div>
              )}
              {routine.trigger === 'vpn' && (
                <p className="muted small-text">
                  {state.settings.vpnHost ? `VPN now: ${state.vpn === null ? 'checking…' : state.vpn ? 'connected' : 'not connected'}` : `Set a VPN host in Settings (${kbd(',')}) for this trigger to work.`}
                </p>
              )}
              {routine.trigger !== 'manual' && !routine.enabled && <p className="muted small-text">This task is off, so it will not start on its own.</p>}
              {routine.trigger !== 'manual' && routine.enabled && startsTomorrow(state.settings.routines.find((r) => r.id === routine.id)) && (
                <p className="muted small-text">Today's time has already passed, so the first run is on the next day it applies.</p>
              )}
            </section>

            <section className="section">
              <h2 className="section-title">Recent runs</h2>
              {runs.length === 0 && <p className="muted small-text">None yet.</p>}
              {runs.length > 0 && (
                <ul className="runs">
                  {runs.map((r) => {
                    const s = state.sessions.find((x) => x.id === r.sessionId);
                    return (
                      <li key={r.sessionId}>
                        <button className="run-row" onClick={() => s && onOpenSession(s.id)} disabled={!s}>
                          {s ? <StatusIcon status={s.status} unseen={s.unseen} size={14} /> : <Clock size={14} />}
                          <span>{new Date(r.startedAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                          <span className="muted">{r.reason === 'vpn' ? 'VPN' : r.reason === 'missed' ? 'caught up' : r.reason === 'time' ? 'on time' : 'by hand'}</span>
                          <span className="grow" />
                          <span className="muted">{s ? (s.unseen ? 'done · open' : `${STATUS_LABEL[s.status]} · open`) : 'session closed'}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <button className="btn danger ghost small start" onClick={() => setConfirmRemove(true)}>
              <Trash /> Delete task
            </button>
            {confirmStep !== null && routine.steps[confirmStep] !== undefined && (
              <Modal title={`Remove step ${confirmStep + 1}?`} onClose={() => setConfirmStep(null)} width={460}>
                <div className="form">
                  <p className="confirm-text mono">{routine.steps[confirmStep]}</p>
                  <div className="form-actions">
                    <button className="btn ghost" onClick={() => setConfirmStep(null)}>
                      Cancel
                    </button>
                    <button
                      className="btn danger"
                      autoFocus
                      onClick={() => {
                        update({ steps: routine.steps.filter((_, j) => j !== confirmStep) });
                        setConfirmStep(null);
                      }}
                    >
                      Remove step
                    </button>
                  </div>
                </div>
              </Modal>
            )}
            {confirmRemove && (
              <Modal title={`Delete "${routine.name}"?`} onClose={() => setConfirmRemove(false)} width={460}>
                <div className="form">
                  <p className="confirm-text">
                    The task and its {routine.instructions.trim() ? `instructions (${routine.instructions.trim().length} characters)` : 'settings'}
                    {routine.steps.length ? ` and ${routine.steps.length} ${routine.steps.length === 1 ? 'step' : 'steps'}` : ''} are deleted; this cannot be undone. Its runs stay open as sessions.
                  </p>
                  <div className="form-actions">
                    <button className="btn ghost" onClick={() => setConfirmRemove(false)}>
                      Cancel
                    </button>
                    <button className="btn danger" autoFocus onClick={remove}>
                      Delete task
                    </button>
                  </div>
                </div>
              </Modal>
            )}
          </div>
        </div>
      ) : (
        <div className="page center">
          <div className="welcome">
            <Clock size={32} />
            <p className="muted">A scheduled task gives Claude its instructions on its own: every morning, when you connect to the VPN, or when you press Run now.</p>
            <button className="btn primary" onClick={add}>
              <Plus /> New task
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- First start ------------------------------------------------------------------------------

const WELCOME_STEPS = [
  { title: 'Add your first project', text: 'The folder of a repository you work in. It opens with a terminal, ready for Claude.' },
  { title: 'Start sessions', text: 'One per task, each in its own terminal, optionally in its own git worktree. Quit or reboot: they all come back.' },
  { title: 'Watch the herd', text: 'The dashboard shows which session is working, which needs you and which is done, and tells you when one finishes.' },
];

export function Welcome({ busy, onAddProject, onSettings }: { busy: boolean; onAddProject(): void; onSettings(): void }) {
  return (
    <div className="page center">
      <div className="welcome">
        <Logo size={72} />
        <h1>Welcome to Wranglr</h1>
        <p className="muted">All your Claude Code sessions in one window, grouped by project.</p>
        <ol className="welcome-steps">
          {WELCOME_STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="welcome-num">{i + 1}</span>
              <span>
                <b>{s.title}</b>
                <span className="muted">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <button className="btn primary" onClick={onAddProject} disabled={busy}>
          <Plus /> {busy ? 'Choose a folder…' : 'Add project'}
        </button>
        <p className="welcome-note muted">
          Optional: connect Jira, GitHub or Bitbucket in{' '}
          <button className="link-btn inline" onClick={onSettings}>
            Settings
          </button>{' '}
          to see your tickets and pull requests here.
        </p>
      </div>
    </div>
  );
}
