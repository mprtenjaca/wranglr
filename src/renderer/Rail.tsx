import type { AppState, Project, Routine, SessionView } from '../shared/types';
import { Chevron, Clock, Plus, Restart, RestoredIcon, StatusIcon, STATUS_LABEL } from './Icons';
import { shortPath, ticketIn } from './rp';

interface Props {
  state: AppState;
  view: string;
  busy: string;
  /** The project new sessions go to. */
  currentProjectId: string;
  onSelect(id: string): void;
  onToggleProject(id: string): void;
  /** A terminal in the project, at once. */
  onQuickSession(projectId: string): void;
  /** The new-session dialog, with the project chosen. */
  onNewSession(projectId: string): void;
  onNewProject(): void;
  onProjectMenu(project: Project, x: number, y: number): void;
  onSessionMenu(session: SessionView, x: number, y: number): void;
  /** Scheduled tasks, showing this one when given. */
  onOpenRoutines(id?: string): void;
  /** The right-click menu of a scheduled task; `run` is its latest run, if it has one. */
  onRoutineMenu(routine: Routine, run: SessionView | undefined, x: number, y: number): void;
}

export function displayTicket(s: SessionView): string {
  if (s.ticket || s.ticketOff) return s.ticket;
  return branchTicket(s);
}

/** The ticket key in the session's branch or worktree, whatever the user set. */
export function branchTicket(s: SessionView): string {
  return ticketIn(s.branch, s.worktree ? s.cwd : '', s.workBranch, s.workPath, s.gitBranch);
}

/** The state in words, as the icon shows it. */
export function statusText(s: SessionView): string {
  if (s.unseen) return 'done';
  if (s.restored && s.status !== 'working' && s.status !== 'blocked') return 'restored';
  return STATUS_LABEL[s.status];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * What Claude left running in the background, in words ("2 agents", "1 agent · 1 task"); empty
 * when nothing. `agentsOnly` leaves the other tasks out, for the sidebar's narrow line.
 */
export function backgroundText(s: SessionView, agentsOnly = false): string {
  const b = s.background;
  if (!b) return '';
  return [b.agents.length ? plural(b.agents.length, 'agent') : '', b.otherTasks.length && !agentsOnly ? plural(b.otherTasks.length, 'task') : ''].filter(Boolean).join(' · ');
}

/** " · 2 agents" after the state, separator included: yellow while subagents run, dim for other tasks; nothing when none. */
export function BackgroundSuffix({ s, agentsOnly = false }: { s: SessionView; agentsOnly?: boolean }) {
  const text = backgroundText(s, agentsOnly);
  if (!text || !s.background) return null;
  const lines = [...s.background.agents.map((a) => `agent: ${a}`), ...s.background.otherTasks.map((t) => `task: ${t}`)];
  return (
    <>
      {' · '}
      <span className={`bg-work${s.background.agents.length ? ' agents' : ''}`} title={`Still running in the background\n${lines.join('\n')}`}>
        {text}
      </span>
    </>
  );
}

/** The line under a session's title: what happens in it, what runs in the background, then the branch it is on. */
function sub(s: SessionView) {
  if (s.queued) return `routine · ${s.queued} to go`;
  const where = s.workPath ? `wt ${s.workBranch || s.workPath.split('/').pop()}` : s.gitBranch ? `${s.gitWorktree ? 'wt ' : ''}${s.gitBranch}` : '';
  return (
    <>
      {statusText(s)}
      <BackgroundSuffix s={s} agentsOnly />
      {where && ` · ${where}`}
    </>
  );
}

function ProjectGroup({ project, sessions, props }: { project: Project; sessions: SessionView[]; props: Props }) {
  const { state } = props;
  const open = state.openProjectIds.includes(project.id);
  const attention = sessions.filter((s) => s.status === 'blocked' || s.unseen).length;
  const working = sessions.filter((s) => s.status === 'working').length;
  const current = props.currentProjectId === project.id;
  return (
    <div className="project" style={{ ['--pc' as string]: project.color }}>
      <div
        className={`project-row${current ? ' current' : ''}`}
        onContextMenu={(e) => {
          e.preventDefault();
          props.onProjectMenu(project, e.clientX, e.clientY);
        }}
      >
        <button className="project-toggle" onClick={() => props.onToggleProject(project.id)} aria-expanded={open} title={shortPath(project.path)}>
          <Chevron open={open} />
          <span className="proj-dot" />
          <span className="project-name">{project.name}</span>
          {attention > 0 && <span className="dot red" aria-label={`${attention} need you`} />}
          {attention === 0 && working > 0 && <span className="dot yellow" aria-label={`${working} working`} />}
          <span className="project-count">{sessions.length || ''}</span>
        </button>
        <button
          className="icon-btn small"
          aria-label={`New terminal in ${project.name}`}
          title={`New terminal in ${project.name} · right-click for options`}
          onClick={() => props.onQuickSession(project.id)}
        >
          <Plus size={14} />
        </button>
      </div>
      {open && (
        <div className="sessions">
          {sessions.map((s) => {
            const ticket = displayTicket(s);
            const selected = props.view === 'session' && state.selectedSessionId === s.id;
            return (
              <button
                key={s.id}
                className={`session-row${selected ? ' on' : ''}${s.unseen ? ' unseen' : ''}${s.restored ? ' restored' : ''}`}
                title={
                  s.workPath
                    ? `${s.displayTitle}\nClaude works in the worktree ${s.workPath} (${s.workBranch})`
                    : s.gitBranch
                      ? `${s.displayTitle}\n${s.gitWorktree ? 'worktree · ' : ''}${s.gitBranch}`
                      : s.displayTitle
                }
                onClick={() => props.onSelect(s.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  props.onSessionMenu(s, e.clientX, e.clientY);
                }}
              >
                <span className="session-icon">
                  <StatusIcon status={s.status} unseen={s.unseen} restored={s.restored} />
                </span>
                <span className="session-text">
                  <span className="session-title">{s.displayTitle}</span>
                  <span className="session-sub">{sub(s)}</span>
                </span>
                {ticket && <span className="ticket">{ticket}</span>}
              </button>
            );
          })}
          <button className="session-new" onClick={() => props.onNewSession(project.id)} title={`New session in ${project.name}: Claude or a terminal, a ticket, a worktree`}>
            <Plus size={13} /> New session
          </button>
        </div>
      )}
    </div>
  );
}

export function Rail(props: Props) {
  const { state } = props;
  const routines = state.settings.routines;
  // Sessions the user started; the runs of scheduled tasks are listed under Scheduled instead.
  const own = state.sessions.filter((s) => !s.routineId);
  const restoredCount = own.filter((s) => s.restored).length;
  return (
    <nav className="rail" aria-label="Projects and sessions">
      <div className="rail-scroll">
        <div className="rail-head">
          <span>Projects</span>
          {restoredCount > 0 && (
            <span className="rail-note" title="Came back after the restart; each loses the mark when you open it">
              <Restart size={12} /> {restoredCount} restored
            </span>
          )}
        </div>
        {state.projects.map((p) => (
          <ProjectGroup key={p.id} project={p} sessions={own.filter((s) => s.projectId === p.id)} props={props} />
        ))}
        <button className="rail-add" onClick={props.onNewProject} disabled={props.busy === 'project'}>
          <Plus size={14} /> {props.busy === 'project' ? 'Choose a folder…' : 'Add project'}
        </button>

        <div className="rail-head spaced">
          <span>Scheduled</span>
          <button className="link-btn" onClick={() => props.onOpenRoutines()}>
            Edit
          </button>
        </div>
        {routines.length === 0 && (
          <button className="session-empty" onClick={() => props.onOpenRoutines()}>
            New scheduled task
          </button>
        )}
        {routines.map((r) => {
          // The latest run of the task: a click opens it; with no run yet it opens the task itself.
          const run = state.sessions.filter((s) => s.routineId === r.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          const selected = !!run && props.view === 'session' && state.selectedSessionId === run.id;
          const busy = run && (run.status === 'working' || run.status === 'blocked');
          return (
            <button
              key={r.id}
              className={`routine-row${selected ? ' on' : ''}`}
              title={run ? 'Open the latest run' : 'Open the task'}
              onClick={() => (run ? props.onSelect(run.id) : props.onOpenRoutines(r.id))}
              onContextMenu={(e) => {
                e.preventDefault();
                props.onRoutineMenu(r, run, e.clientX, e.clientY);
              }}
            >
              <span className="routine-icon">
                {busy ? <StatusIcon status={run.status} /> : <Clock size={16} />}
                {run?.unseen && <span className="badge-dot" />}
              </span>
              <span className="session-title">{r.name}</span>
              <span className="routine-meta">{run?.unseen ? 'new' : busy ? STATUS_LABEL[run.status] : r.trigger === 'manual' ? 'manual' : !r.enabled ? 'off' : r.time}</span>
            </button>
          );
        })}
      </div>
      <div className="legend" aria-label="What the icons mean">
        <span>
          <StatusIcon status="working" size={12} /> working
        </span>
        <span>
          <StatusIcon status="blocked" size={12} /> needs you
        </span>
        <span>
          <span className="legend-done" /> done
        </span>
        <span>
          <RestoredIcon size={12} /> restored
        </span>
        <span>
          <StatusIcon status="idle" size={12} /> ready
        </span>
        <span>
          <StatusIcon status="shell" size={12} /> terminal
        </span>
      </div>
    </nav>
  );
}
