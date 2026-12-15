import { FILE_MANAGER, kbd, shortcutKey } from './platform';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APP_NAME, PROJECT_COLORS } from '../shared/brand';
import { type AppState, type ClaudeConversation, type NewSession, type Plan, type Project, type Secrets, type SessionView, type Settings, type Skill, type WorkTicket } from '../shared/types';
import { PlansView } from './Plans';
import { ConversationsView } from './Conversations';
import { ContextMenu, Modal, NewSessionDialog, Palette, RenameDialog, SettingsDialog, Toasts, type MenuColors, type MenuItem, type Toast } from './Dialogs';
import { DiffView, GitPanel, type DiffRequest } from './Git';
import { Bolt, Clock, Close, HistoryIcon, Logo, PipelineIcon, Plus, Sliders, StatusIcon, Sun } from './Icons';
import { displayTicket, Rail } from './Rail';
import { rp } from './rp';
import { TerminalView, chime, focusTerminal, sendToSession, setTerminalTheme } from './Terminal';
import { RoutinesView, SessionHeader, TodayView, Welcome } from './Views';
import { isOffline, prSide, PrsMenu, RefreshButton, TicketsMenu, toReview } from './Work';

type View = 'session' | 'today' | 'routines' | 'conversations' | 'plans';

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

function writeBool(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // ignore
  }
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Claude is in the terminal and can take a message. */
function hasClaude(s: SessionView): boolean {
  return s.status === 'idle' || s.status === 'working' || s.status === 'blocked';
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [view, setView] = useState<View>('today');
  const [mounted, setMounted] = useState<string[]>([]);
  const [gitOpen, setGitOpen] = useState(() => readBool('gitOpen', false));
  const [palette, setPalette] = useState(false);
  const [newSession, setNewSession] = useState<{ projectId: string; prompt?: string; ticket?: WorkTicket } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; colors?: MenuColors } | null>(null);
  /** The change shown over the terminal, when a file or a commit was clicked in the git panel. */
  const [diff, setDiff] = useState<DiffRequest | null>(null);
  const [gitWidth, setGitWidth] = useState(() => Number(localStorage.getItem('gitWidth')) || 340);
  /** The folder the list of Claude sessions is narrowed to; empty for all. */
  const [convFolder, setConvFolder] = useState('');
  /** Resume opens on the search through everything said (⌘P) rather than the title filter. */
  const [convFullText, setConvFullText] = useState(false);
  const [rename, setRename] = useState<{ title: string; label: string; value: string; save(v: string): void } | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; text: string; action: string; run(): void } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  /** The session shown in the right half of the session view; empty without a split. */
  const [splitId, setSplitId] = useState('');
  /** The scheduled task to show when Scheduled opens; empty shows the first. */
  const [routineFocus, setRoutineFocus] = useState('');
  /** The research shown under Plans; empty shows the form for a new one, filled with `planPrefill`. */
  const [planFocus, setPlanFocus] = useState('');
  const [planPrefill, setPlanPrefill] = useState({ pipelineId: '', input: '' });
  /** What is in progress, so its button can say so: 'project', or a routine's id. */
  const [busy, setBusy] = useState('');
  const toastId = useRef(0);

  const toast = useCallback((text: string, kind: Toast['kind'] = 'ok', action?: Toast['action']) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, kind, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 4000);
  }, []);

  const open = useCallback((id: string) => {
    setView('session');
    setDiff(null);
    setMounted((m) => (m.includes(id) ? m : [...m, id]));
    void rp.selectSession(id);
    setState((s) => (s ? { ...s, selectedSessionId: id } : s));
    focusTerminal(id);
  }, []);

  useEffect(() => {
    void rp.getState().then((s) => {
      setState(s);
      // Back where you left off: the session on screen at the last quit.
      if (s.selectedSessionId && s.sessions.some((x) => x.id === s.selectedSessionId)) open(s.selectedSessionId);
    });
    void rp.listSkills().then(setSkills);
    const offState = rp.onState(setState);
    const offFocus = rp.onFocusSession((id) => open(id));
    const offChime = rp.onChime(chime);
    return () => {
      offState();
      offFocus();
      offChime();
    };
  }, [open]);

  // The main process needs to know when Today is on screen: a session that finishes then just moves to Recent.
  useEffect(() => rp.setView(view), [view]);

  // The theme: the user's choice, or the system's when they follow it.
  const themeChoice = state?.settings.theme ?? 'dark';
  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const theme = themeChoice === 'system' ? (system.matches ? 'light' : 'dark') : themeChoice;
      document.documentElement.dataset.theme = theme;
      rp.setChromeTheme(theme);
      // The terminal stays dark in the light theme: Claude Code and the shell are set up for a dark
      // background, and their colours would turn unreadable on a light one.
      setTerminalTheme('dark');
    };
    apply();
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [themeChoice]);

  useEffect(() => {
    try {
      localStorage.setItem('gitWidth', String(gitWidth));
    } catch {
      // ignore
    }
  }, [gitWidth]);

  const selected = useMemo(
    () => (state && state.selectedSessionId ? state.sessions.find((s) => s.id === state.selectedSessionId) ?? null : null),
    [state],
  );
  // New sessions go where the user last worked: the project of the session last opened.
  const currentGroup = (selected && state?.projects.some((p) => p.id === selected.projectId) ? selected.projectId : state?.projects[0]?.id) ?? '';

  // Terminals of sessions that are gone are dropped.
  useEffect(() => {
    if (!state) return;
    setMounted((m) => {
      const next = m.filter((id) => state.sessions.some((s) => s.id === id));
      return next.length === m.length ? m : next;
    });
    // A split whose session closed, or that is now the one on the left, closes.
    if (splitId && (!state.sessions.some((s) => s.id === splitId) || state.selectedSessionId === splitId)) setSplitId('');
  }, [state, splitId]);

  /** Shows a session in the right half. */
  const openRight = useCallback((id: string) => {
    setMounted((m) => (m.includes(id) ? m : [...m, id]));
    setSplitId(id);
    setView('session');
  }, []);

  const saveSettings = useCallback(async (settings: Settings, secrets?: Secrets) => {
    setState(await rp.saveSettings(settings, secrets));
  }, []);

  const createSession = useCallback(
    async (input: NewSession): Promise<string | null> => {
      const r = await rp.createSession(input);
      setState(r.state);
      if (r.error) return r.error;
      setNewSession(null);
      if (r.sessionId) open(r.sessionId);
      return null;
    },
    [open],
  );

  /** A terminal in a group, at once: what the + beside a project does. */
  const quickSession = useCallback(
    async (projectId: string) => {
      const failed = await createSession({ projectId, claude: false, title: '', ticket: '', branch: '', worktree: false });
      if (failed) toast(failed, 'error');
    },
    [createSession, toast],
  );

  const addProject = useCallback(async () => {
    setBusy('project');
    const r = await rp.addProject();
    setBusy('');
    setState(r.state);
    if (r.error) toast(r.error, 'error');
    else if (r.sessionId) {
      setNewSession(null);
      open(r.sessionId);
    }
  }, [open, toast]);

  const resumeConversation = useCallback(
    async (conversation: ClaudeConversation) => {
      setBusy(conversation.id);
      const r = await rp.resumeConversation(conversation);
      setBusy('');
      setState(r.state);
      if (r.error) toast(r.error, 'error');
      else if (r.sessionId) open(r.sessionId);
    },
    [open, toast],
  );

  const runRoutine = useCallback(
    async (id: string) => {
      setBusy(id);
      const r = await rp.runRoutine(id);
      setBusy('');
      setState(r.state);
      if (r.error) toast(r.error, 'error');
      else if (r.sessionId) {
        // The name comes from the answer: the task may have been renamed a moment before it ran.
        const name = r.state.settings.routines.find((x) => x.id === id)?.name ?? 'Task';
        open(r.sessionId);
        toast(`Started: ${name}`);
      }
    },
    [open, toast],
  );

  const toggleFavorite = useCallback(
    (invoke: string) => {
      if (!state) return;
      const favs = state.settings.favoriteSkills;
      void saveSettings({ ...state.settings, favoriteSkills: favs.includes(invoke) ? favs.filter((f) => f !== invoke) : [...favs, invoke] });
    },
    [state, saveSettings],
  );

  /** The dialog for a new session in a project; with no project yet, a project is asked for first. */
  const newSessionIn = useCallback(
    (projectId: string, prompt?: string) => {
      if (projectId) setNewSession({ projectId, prompt });
      else void addProject();
    },
    [addProject],
  );

  /**
   * A skill goes to the Claude on screen. In a plain terminal it starts Claude with the skill;
   * with no session on screen it opens a new one with the skill as the first message.
   */
  const runSkill = useCallback(
    (invoke: string, submit: boolean) => {
      setPalette(false);
      if (view === 'session' && selected) {
        if (hasClaude(selected)) {
          sendToSession(selected.id, invoke, submit);
          return;
        }
        if (selected.status === 'shell') {
          sendToSession(selected.id, `claude ${shellQuote(invoke.trim())}`, submit);
          return;
        }
      }
      newSessionIn(currentGroup, invoke.trim());
    },
    [view, selected, currentGroup, newSessionIn],
  );

  /** The session that works on a ticket, if one does. */
  const sessionFor = useCallback((key: string) => state?.sessions.find((s) => !s.routineId && displayTicket(s) === key), [state]);

  /** A ticket from Jira: its session when it has one, else a new session for it. */
  const openTicket = useCallback(
    (t: WorkTicket) => {
      const existing = sessionFor(t.key);
      if (existing) open(existing.id);
      else if (currentGroup) setNewSession({ projectId: currentGroup, ticket: t });
      else void addProject();
    },
    [sessionFor, open, currentGroup, addProject],
  );

  /** The research form for a ticket. */
  const researchTicket = useCallback((t: WorkTicket) => {
    setPlanPrefill({ pipelineId: 'research', input: t.key });
    setPlanFocus('');
    setView('plans');
  }, []);

  /** A session that continues a research's conversation, so Claude has everything it read. */
  const openPlanSession = useCallback(
    async (plan: Plan) => {
      const existing = state?.sessions.find((s) => s.claudeSessionId === plan.claudeSessionId);
      if (existing) {
        open(existing.id);
        return;
      }
      const failed = await createSession({ projectId: plan.projectId, title: `${plan.ticket || plan.pipelineName} ${plan.summary}`.trim(), ticket: plan.ticket, branch: '', worktree: false, claude: true, resumeId: plan.claudeSessionId });
      if (failed) toast(failed, 'error');
    },
    [state, open, createSession, toast],
  );

  const toggleProject = useCallback(
    (key: string) => {
      if (!state) return;
      const ids = state.openProjectIds.includes(key) ? state.openProjectIds.filter((x) => x !== key) : [...state.openProjectIds, key];
      setState({ ...state, openProjectIds: ids });
      void rp.setOpenProjects(ids);
    },
    [state],
  );

  const closeSession = useCallback(
    (s: SessionView) => {
      const close = async () => {
        setState(await rp.removeSession(s.id));
        toast(`Closed: ${s.displayTitle}`);
      };
      // Closing ends the terminal and whatever runs in it: always asked first.
      const busy = s.status === 'working' || s.status === 'blocked';
      setConfirm({
        title: `Close "${s.displayTitle}"?`,
        text: `${busy ? `Claude is still ${s.status === 'working' ? 'working' : 'waiting for you'} in it. ` : ''}The terminal and anything running in it end.${s.hasConversation ? ' The Claude conversation stays resumable from Resume.' : ''}${s.gitWorktree || s.worktree ? ' The worktree folder stays on disk.' : ''}`,
        action: 'Close session',
        run: () => void close(),
      });
    },
    [toast],
  );

  // Keyboard: ⌘K skills, ⌘N new session, ⌘T new terminal, ⌘J today, ⌘B git panel, ⌘, settings, ⌘1-9 sessions.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = shortcutKey(e);
      if (!k || !state) return;
      if (k === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (k === 'n') {
        e.preventDefault();
        newSessionIn(currentGroup);
      } else if (k === 't') {
        e.preventDefault();
        if (currentGroup) void quickSession(currentGroup);
        else void addProject();
      } else if (k === 'j') {
        e.preventDefault();
        setView('today');
      } else if (k === 'p') {
        e.preventDefault();
        setConvFolder('');
        setConvFullText(true);
        setView('conversations');
      } else if (k === 'b') {
        e.preventDefault();
        setGitOpen((g) => (writeBool('gitOpen', !g), !g));
      } else if (k === ',') {
        e.preventDefault();
        setSettingsOpen(true);
      } else if (/^[1-9]$/.test(k)) {
        const ordered = state.projects.flatMap((p) => (state.openProjectIds.includes(p.id) ? state.sessions.filter((s) => !s.routineId && s.projectId === p.id) : []));
        const target = ordered[Number(k) - 1];
        if (target) {
          e.preventDefault();
          open(target.id);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [state, currentGroup, open, quickSession, newSessionIn, addProject]);

  if (!state) return <div className="app loading" />;

  const needs = state.sessions.filter((s) => s.status === 'blocked' || s.unseen).length;
  const working = state.sessions.filter((s) => s.status === 'working').length;
  const favorites = state.settings.favoriteSkills;
  const scheduledNew = state.sessions.filter((s) => s.routineId && s.unseen).length;
  const reviewCount = toReview(state.work).length;
  const plansRunning = state.plans.filter((p) => p.status === 'running').length;
  const plansNew = state.plans.filter((p) => p.status !== 'running' && !p.seen).length;

  const projectMenu = (p: Project, x: number, y: number) => {
    const create: MenuItem[] = [
      { label: 'New terminal', onClick: () => void quickSession(p.id) },
      { label: 'New session with options…', onClick: () => setNewSession({ projectId: p.id }) },
    ];
    const count = state.sessions.filter((s) => s.projectId === p.id).length;
    const remove = async () => {
      setState(await rp.removeProject(p.id));
      toast(`Removed: ${p.name}`);
    };
    setMenu({
      x,
      y,
      colors: { options: PROJECT_COLORS, current: p.color, onPick: async (color) => setState(await rp.setProjectColor(p.id, color)) },
      items: [
        ...create,
        {
          label: 'Resume a Claude session…',
          onClick: () => {
            setConvFolder(p.path);
            setView('conversations');
          },
        },
        { label: 'Rename…', onClick: () => setRename({ title: 'Rename project', label: 'Name', value: p.name, save: async (v) => setState(await rp.renameProject(p.id, v)) }) },
        { label: `Show in ${FILE_MANAGER}`, onClick: () => void rp.openPath(p.path) },
        {
          label: 'Remove from the app',
          danger: true,
          onClick: () =>
            setConfirm({
              title: `Remove ${p.name}?`,
              text: `${count ? `Its ${count} ${count === 1 ? 'session closes' : 'sessions close'}. ` : ''}The project leaves the app; the folder and its files stay as they are.`,
              action: 'Remove project',
              run: () => void remove(),
            }),
        },
      ],
    });
  };

  const sessionMenu = (s: SessionView, x: number, y: number) =>
    setMenu({
      x,
      y,
      items: [
        { label: 'Open', onClick: () => open(s.id) },
        {
          label: 'Rename…',
          onClick: () =>
            setRename({ title: 'Rename session', label: 'Title (empty lets Claude name it)', value: s.title, save: async (v) => setState(await rp.renameSession(s.id, v, s.ticket, s.ticketOff)) }),
        },
        ...(s.status === 'shell' ? [{ label: 'Start Claude', onClick: () => (open(s.id), sendToSession(s.id, 'claude', true)) }] : []),
        ...(s.status === 'exited' ? [{ label: 'Reopen', onClick: () => void rp.restart(s.id) }] : []),
        ...(state.selectedSessionId !== s.id && splitId !== s.id ? [{ label: 'Open on the right', onClick: () => openRight(s.id) }] : []),
        ...(splitId === s.id ? [{ label: 'Close the right pane', onClick: () => setSplitId('') }] : []),
        { label: 'Show folder', onClick: () => void rp.openPath(s.cwd) },
        {
          // Found on its own from what Claude touches; this is for when it guesses wrong.
          label: s.workPath ? 'Change the worktree…' : 'Set the worktree…',
          onClick: async () => {
            const r = await rp.setWorkPath(s.id, true);
            setState(r.state);
            if (r.error) toast(r.error, 'error');
          },
        },
        ...(s.workPath ? [{ label: 'Forget the worktree', onClick: async () => setState((await rp.setWorkPath(s.id, false)).state) }] : []),
        { label: 'Close session', danger: true, onClick: () => closeSession(s) },
      ],
    });

  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand">
          <Logo />
          <span>{APP_NAME}</span>
        </div>
        <span className="divider" />
        {/* Screens: each opens a view in the main area. */}
        <nav className="view-tabs" aria-label="Screens">
          <button className={`tool${view === 'today' ? ' on' : ''}`} onClick={() => setView('today')} title={`Dashboard (${kbd('J')})`}>
            <Sun /> <span className="tool-label">Dashboard</span>
            {needs > 0 && <span className="count red">{needs}</span>}
          </button>
          <button className={`tool${view === 'routines' ? ' on' : ''}`} onClick={() => setView('routines')} title="Scheduled tasks">
            <Clock /> <span className="tool-label">Scheduled</span>
            {scheduledNew > 0 && <span className="count blue">{scheduledNew}</span>}
          </button>
          <button
            className={`tool${view === 'conversations' ? ' on' : ''}`}
            onClick={() => {
              setConvFolder('');
              setConvFullText(false);
              setView('conversations');
            }}
            title={`Claude sessions on this computer: resume any of them here; ${kbd('P')} searches everything said in them`}
          >
            <HistoryIcon /> <span className="tool-label">Resume</span>
          </button>
          <button className={`tool${view === 'plans' ? ' on' : ''}`} onClick={() => setView('plans')} title="Plans: read-only Claude pipelines that research a ticket, a pull request or a build and write an overview">
            <PipelineIcon /> <span className="tool-label">Plans</span>
            {plansRunning > 0 && <span className="count grey">{plansRunning}…</span>}
            {plansNew > 0 && <span className="count blue">{plansNew}</span>}
          </button>
        </nav>
        {(state.work.jira.configured || prSide(state.work).configured) && <span className="divider" />}
        {/* Lists from the connectors: each opens a menu under its button. */}
        {state.work.jira.configured && (
          <TicketsMenu state={state} skills={skills} onTicket={openTicket} onResearch={researchTicket} hasSession={(key) => !!sessionFor(key)} onRunSkill={(s) => runSkill(s, true)} onSettings={() => setSettingsOpen(true)} />
        )}
        {prSide(state.work).configured && (
          <PrsMenu state={state} skills={skills} onRunSkill={(s) => runSkill(s, true)} onSettings={() => setSettingsOpen(true)} />
        )}
        <span className="grow" />
        <button className={`tool${palette ? ' on' : ''}`} onClick={() => setPalette(true)} title={`Skills (${kbd('K')})`}>
          <Bolt /> <span className="tool-label">Skills</span>
          <kbd>{kbd('K')}</kbd>
        </button>
        <button className="btn primary" onClick={() => newSessionIn(currentGroup)} title={`New session with options (${kbd('N')}) · a plain terminal: ${kbd('T')}`}>
          <Plus /> Session
        </button>
        <button className="icon-btn" aria-label="Settings" title={`Settings (${kbd(',')})`} onClick={() => setSettingsOpen(true)}>
          <Sliders />
        </button>
      </header>

      <div className="body">
        <Rail
          state={state}
          view={view}
          busy={busy}
          onSelect={open}
          onToggleProject={toggleProject}
          onQuickSession={(projectId) => void quickSession(projectId)}
          onNewSession={(projectId) => newSessionIn(projectId)}
          currentProjectId={currentGroup}
          onNewProject={() => void addProject()}
          onProjectMenu={projectMenu}
          onSessionMenu={sessionMenu}
          onOpenRoutines={(id) => {
            setRoutineFocus(id ?? '');
            setView('routines');
          }}
          onRoutineMenu={(r, run, x, y) =>
            setMenu({
              x,
              y,
              items: [
                { label: 'Run now', onClick: () => void runRoutine(r.id) },
                {
                  label: 'Edit',
                  onClick: () => {
                    setRoutineFocus(r.id);
                    setView('routines');
                  },
                },
                ...(run ? [{ label: 'Open the latest run', onClick: () => open(run.id) }, { label: 'Close the latest run', danger: true, onClick: () => closeSession(run) }] : []),
              ],
            })
          }
        />

        <main className="main">
          {view === 'today' && state.projects.length === 0 && state.sessions.length === 0 && <Welcome busy={busy === 'project'} onAddProject={() => void addProject()} onSettings={() => setSettingsOpen(true)} />}
          {view === 'today' && (state.projects.length > 0 || state.sessions.length > 0) && (
            <TodayView
              state={state}
              running={busy}
              onOpen={open}
              onNewSession={() => newSessionIn(currentGroup)}
              onRunRoutine={(id) => void runRoutine(id)}
              onTicket={openTicket}
              onResearch={researchTicket}
              hasSession={(key) => !!sessionFor(key)}
              onSettings={() => setSettingsOpen(true)}
            />
          )}
          {view === 'plans' && (
            <PlansView
              state={state}
              currentProject={currentGroup}
              prefill={planPrefill}
              focusId={planFocus}
              onFocus={(id) => {
                setPlanFocus(id);
                if (!id) setPlanPrefill({ pipelineId: '', input: '' });
              }}
              onSaveSettings={(s) => saveSettings(s).then(() => toast('Pipelines saved'))}
              onOpenSession={(p) => void openPlanSession(p)}
              onError={(text) => toast(text, 'error')}
              onToast={(text) => toast(text)}
            />
          )}
          {view === 'routines' && <RoutinesView state={state} skills={skills} running={busy} focusId={routineFocus} onSave={saveSettings} onRun={(id) => void runRoutine(id)} onOpenSession={open} />}
          {view === 'conversations' && (
            <ConversationsView state={state} folder={convFolder} busy={busy} fullText={convFullText} onResume={(c) => void resumeConversation(c)} onOpenSession={open} onClearFolder={() => setConvFolder('')} />
          )}
          <div className="session-view" style={{ display: view === 'session' ? 'flex' : 'none' }}>
            {selected && (
              <SessionHeader
                session={selected}
                project={state.projects.find((p) => p.id === selected.projectId)}
                work={state.work}
                gitOpen={gitOpen}
                onToggleGit={() => setGitOpen((g) => (writeBool('gitOpen', !g), !g))}
                onRename={async (title, ticket, ticketOff) => setState(await rp.renameSession(selected.id, title, ticket, ticketOff))}
                onStartClaude={() => sendToSession(selected.id, 'claude', true)}
                splitOpen={!!splitId}
                onSplit={(x, y) =>
                  setMenu({
                    x,
                    y,
                    items: [
                      {
                        label: 'New terminal here',
                        onClick: async () => {
                          const r = await rp.createSession({ projectId: selected.projectId, claude: false, title: '', ticket: '', branch: '', worktree: false, cwd: selected.workPath || selected.cwd });
                          if (r.error || !r.sessionId) {
                            setState(r.state);
                            return toast(r.error ?? 'No terminal', 'error');
                          }
                          // The new terminal goes right; the one on screen stays on the left.
                          setState({ ...r.state, selectedSessionId: selected.id });
                          void rp.selectSession(selected.id);
                          openRight(r.sessionId);
                        },
                      },
                      ...state.sessions
                        .filter((s) => s.id !== selected.id && s.id !== splitId)
                        .slice(0, 12)
                        .map((s) => ({ label: `Right: ${s.displayTitle}`, onClick: () => openRight(s.id) })),
                      ...(splitId ? [{ label: 'Close the right pane', onClick: () => setSplitId('') }] : []),
                    ],
                  })
                }
              />
            )}
            <div className="term-split">
              <div className="term-area">
                {mounted
                  .filter((id) => id !== splitId)
                  .map((id) => (
                    <TerminalView key={id} sessionId={id} visible={view === 'session' && state.selectedSessionId === id} />
                  ))}
                {view === 'session' && !selected && <div className="page center muted">Pick a session on the left.</div>}
                {view === 'session' && diff && <DiffView request={diff} onClose={() => (setDiff(null), selected && focusTerminal(selected.id))} />}
              </div>
              {splitId && (() => {
                const right = state.sessions.find((s) => s.id === splitId);
                if (!right) return null;
                return (
                  <div className="split-pane">
                    <div className="split-head">
                      <StatusIcon status={right.status} unseen={right.unseen} size={14} />
                      <button className="split-title" onClick={() => open(right.id)} title="Make it the main one">
                        {right.displayTitle}
                      </button>
                      <span className="muted small-text">{right.workBranch || right.gitBranch}</span>
                      <span className="grow" />
                      <button className="icon-btn small" aria-label="Close the right pane" title="Close the right pane (the session stays)" onClick={() => setSplitId('')}>
                        <Close size={12} />
                      </button>
                    </div>
                    <div className="term-area">
                      <TerminalView key={right.id} sessionId={right.id} visible={view === 'session'} />
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </main>

        {view === 'session' && selected && gitOpen && <GitPanel folder={selected.cwd} worktree={selected.workPath} width={gitWidth} onWidth={setGitWidth} onOpenDiff={setDiff} />}
      </div>

      <footer className="statusbar">
        {state.settings.vpnHost && (
          <span className="stat">
            <span className={`dot ${state.vpn ? 'green' : 'grey'}`} />
            VPN {state.vpn ? 'connected' : state.vpn === false ? 'not connected' : '…'}
          </span>
        )}
        <span className="stat">
          {state.sessions.length} {state.sessions.length === 1 ? 'session' : 'sessions'}
        </span>
        {working > 0 && (
          <span className="stat">
            <span className="dot yellow" />
            {working} working
          </span>
        )}
        {needs > 0 && (
          <span className="stat">
            <span className="dot red" />
            {needs} {needs === 1 ? 'needs' : 'need'} you
          </span>
        )}
        <span className="grow" />
        {state.updateReady && (
          <button className="stat update" onClick={() => rp.relaunch()} title="A newer Wranglr was installed. Restart to use it; every session comes back.">
            <span className="dot blue" /> New version installed · <span className="update-action">Restart</span>
          </button>
        )}
        {(state.work.jira.configured || prSide(state.work).configured) && (
          <>
            {state.work.jira.configured && (
              <span className="stat" title={state.work.jira.error || 'Jira'}>
                <span className={`dot ${isOffline(state.work.jira) ? 'grey' : state.work.jira.error ? 'red' : state.work.tickets ? 'green' : 'grey'}`} />
                Jira{isOffline(state.work.jira) ? ' · offline' : state.work.tickets ? ` · ${state.work.tickets.length} tickets` : ''}
              </span>
            )}
            {state.work.bitbucket.configured && (
              <span className="stat" title={state.work.bitbucket.error || 'Bitbucket'}>
                <span className={`dot ${isOffline(state.work.bitbucket) ? 'grey' : state.work.bitbucket.error ? 'red' : state.work.prs ? 'green' : 'grey'}`} />
                Bitbucket{isOffline(state.work.bitbucket) ? ' · offline (VPN)' : state.work.prs ? ` · ${state.work.prs.length} PRs${reviewCount ? `, ${reviewCount} to review` : ''}` : ''}
              </span>
            )}
            {state.work.github.configured && (
              <span className="stat" title={state.work.github.error || 'GitHub (gh CLI)'}>
                <span className={`dot ${state.work.github.error ? 'red' : state.work.prs ? 'green' : 'grey'}`} />
                GitHub{state.work.github.error ? ' · error' : state.work.prs ? ` · ${plural(state.work.prs.filter((p) => p.url.includes('github.com')).length, 'PR')}` : ''}
              </span>
            )}
            <RefreshButton work={state.work} />
          </>
        )}
        <span className="stat keys">
          <kbd>{kbd('K')}</kbd> skills <kbd>{kbd('N')}</kbd> session <kbd>{kbd('T')}</kbd> terminal <kbd>{kbd('J')}</kbd> dashboard <kbd>{kbd('P')}</kbd> search
        </span>
      </footer>

      {palette && (
        <Palette
          skills={skills}
          favorites={favorites}
          targetLabel={view === 'session' && selected && selected.status !== 'exited' && selected.status !== 'sleeping' ? `into: ${selected.displayTitle}` : 'new session'}
          onRun={runSkill}
          onToggleFavorite={toggleFavorite}
          onClose={() => setPalette(false)}
        />
      )}
      {newSession && (
        <NewSessionDialog
          state={state}
          projectId={newSession.projectId}
          prompt={newSession.prompt}
          ticket={newSession.ticket}
          onClose={() => setNewSession(null)}
          onCreate={createSession}
          onAddProject={() => void addProject()}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          settings={state.settings}
          tokens={state.tokens}
          work={state.work}
          onTest={() => void rp.testNotification()}
          onClose={() => setSettingsOpen(false)}
          onSave={(s, secrets) => {
            void saveSettings(s, secrets).then(() => toast('Settings saved'));
            setSettingsOpen(false);
          }}
        />
      )}
      {rename && (
        <RenameDialog
          title={rename.title}
          label={rename.label}
          value={rename.value}
          onClose={() => setRename(null)}
          onSave={(v) => {
            rename.save(v);
            setRename(null);
          }}
        />
      )}
      {confirm && (
        <Modal title={confirm.title} onClose={() => setConfirm(null)} width={440}>
          <div className="form">
            <p className="confirm-text">{confirm.text}</p>
            <div className="form-actions">
              <button className="btn ghost" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="btn danger"
                autoFocus
                onClick={() => {
                  confirm.run();
                  setConfirm(null);
                }}
              >
                {confirm.action}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
