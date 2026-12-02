import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROJECT_COLORS } from '../shared/brand';
import type { Pipeline, Plan, Project, Routine, RoutineRun, Session, Settings } from '../shared/types';
import { DEFAULT_PIPELINES } from './pipelines';

export interface Stored {
  version: 2;
  projects: Project[];
  sessions: Session[];
  selectedSessionId: string | null;
  openProjectIds: string[];
  settings: Settings;
  runs: RoutineRun[];
  plans: Plan[];
}

/** A deep copy, so a pipeline edited in the settings never changes the shipped one. */
export function defaultPipelines(): Pipeline[] {
  return JSON.parse(JSON.stringify(DEFAULT_PIPELINES)) as Pipeline[];
}

/**
 * Where scheduled tasks without a project run. `~/Development` when the user has one, the home
 * folder otherwise.
 */
function defaultGeneralFolder(): string {
  if (process.env.RP_GENERAL_FOLDER) return process.env.RP_GENERAL_FOLDER;
  const dev = path.join(os.homedir(), 'Development');
  return fs.existsSync(dev) ? dev : os.homedir();
}

export function defaultSettings(): Settings {
  return {
    favoriteSkills: [],
    notifications: true,
    sound: true,
    theme: 'dark',
    vpnHost: '',
    openAtLogin: false,
    generalFolder: defaultGeneralFolder(),
    notificationsAsked: false,
    jiraSite: '',
    jiraEmail: '',
    bitbucketUrl: '',
    planTools: [],
    github: false,
    menuSkills: { ticket: [], pr: [] },
    pipelines: defaultPipelines(),
    routines: [
      {
        id: 'morning',
        name: 'Morning briefing',
        description: 'What needs me today',
        projectId: '',
        instructions:
          'Prepare a short morning briefing: pull requests waiting for my review, my open tickets and anything that failed overnight. Keep it to one screen and read only; do not change anything.',
        steps: [],
        trigger: 'vpn',
        time: '07:30',
        weekdaysOnly: true,
        enabled: false,
        armedAt: '',
      },
    ],
  };
}

function normalizeRoutine(r: Partial<Routine>): Routine {
  return {
    id: r.id ?? `r-${Date.now().toString(36)}`,
    name: r.name ?? 'Routine',
    description: r.description ?? '',
    projectId: r.projectId ?? '',
    instructions: r.instructions ?? '',
    steps: Array.isArray(r.steps) ? r.steps : [],
    trigger: r.trigger ?? 'manual',
    time: r.time ?? '09:00',
    weekdaysOnly: r.weekdaysOnly ?? true,
    enabled: r.enabled ?? false,
    armedAt: r.armedAt ?? '',
  };
}

function normalizeSession(s: Partial<Session>): Session {
  const now = new Date().toISOString();
  return {
    id: s.id ?? '',
    projectId: s.projectId ?? '',
    title: s.title ?? '',
    autoTitle: s.autoTitle ?? '',
    ticket: s.ticket ?? '',
    ticketOff: s.ticketOff ?? false,
    cwd: s.cwd ?? os.homedir(),
    branch: s.branch ?? '',
    worktree: s.worktree ?? false,
    claudeSessionId: s.claudeSessionId ?? '',
    hasConversation: s.hasConversation ?? false,
    // State files from before terminals existed held Claude sessions only.
    claudeActive: s.claudeActive ?? !!s.hasConversation,
    routineId: s.routineId,
    workPath: s.workPath ?? '',
    createdAt: s.createdAt ?? now,
    lastUsedAt: s.lastUsedAt ?? now,
  };
}

/** The whole app state in one JSON file, written on every change so a quit or a crash loses nothing. */
export class Store {
  private data: Stored;
  /** False on the very first start, when there was no state file yet. */
  readonly existed: boolean;

  private migrated = false;

  constructor(private readonly file: string) {
    this.existed = fs.existsSync(file);
    this.data = this.read();
    if (this.migrated) this.write();
  }

  get(): Stored {
    return this.data;
  }

  update(change: (draft: Stored) => void): Stored {
    const draft: Stored = JSON.parse(JSON.stringify(this.data));
    change(draft);
    this.data = draft;
    this.write();
    return this.data;
  }

  private read(): Stored {
    const defaults = defaultSettings();
    let parsed: Partial<Stored> = {};
    try {
      parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Stored>;
    } catch {
      // first start, or an unreadable file: begin empty
    }
    const settings = { ...defaults, ...(parsed.settings ?? {}) };
    // The Stack menu was removed; its skills are dropped.
    settings.menuSkills = { ticket: parsed.settings?.menuSkills?.ticket ?? [], pr: parsed.settings?.menuSkills?.pr ?? [] };
    // An install from before the question existed has notifications set up already.
    if (parsed.settings && parsed.settings.notificationsAsked === undefined) settings.notificationsAsked = true;
    // Pipelines: the stored ones; before they existed, the shipped ones with the Research step
    // prompts the user may have edited; a built-in one added in a later version joins in.
    const old = parsed.settings as (Partial<Settings> & { planPrompts?: Record<string, string> }) | undefined;
    let pipelines: Pipeline[] = Array.isArray(old?.pipelines) && old.pipelines.length ? old.pipelines : defaultPipelines();
    if (!old?.pipelines && old?.planPrompts) {
      const research = pipelines.find((p) => p.id === 'research');
      for (const step of research?.steps ?? []) if (old.planPrompts[step.id]) step.prompt = old.planPrompts[step.id];
    }
    for (const shipped of defaultPipelines()) if (!pipelines.some((p) => p.id === shipped.id)) pipelines = [...pipelines, shipped];
    // A built-in pipeline stored before `needs` existed takes it from the shipped one.
    pipelines = pipelines.map((p) => (p.builtIn && p.needs === undefined ? { ...p, needs: DEFAULT_PIPELINES.find((d) => d.id === p.id)?.needs ?? '' } : p));
    settings.pipelines = pipelines;
    delete (settings as { planPrompts?: unknown }).planPrompts;
    const research = DEFAULT_PIPELINES[0];
    // Runs from before pipelines were research runs; a run the app was closed in the middle of
    // cannot go on: its process ended with the app.
    const plans: Plan[] = (parsed.plans ?? [])
      .map((p) => ({
        ...p,
        pipelineId: p.pipelineId ?? 'research',
        pipelineName: p.pipelineName ?? research.name,
        input: p.input ?? p.ticket,
        steps: p.steps.map((s) => {
          const def = research.steps.find((d) => d.id === s.name);
          return { ...s, title: s.title ?? def?.title ?? s.name, description: s.description ?? def?.description ?? '', events: s.events ?? [] };
        }),
      }))
      .map((p) =>
      p.status === 'running'
        ? { ...p, status: 'stopped', error: 'The app was closed while it ran.', steps: p.steps.map((s) => (s.status === 'running' || s.status === 'waiting' ? { ...s, status: 'stopped' } : s)) }
        : p,
    );
    settings.routines = (parsed.settings?.routines ?? defaults.routines).map(normalizeRoutine);
    const projects: Project[] = (parsed.projects ?? []).map((p, i) => ({ ...p, color: p.color || PROJECT_COLORS[i % PROJECT_COLORS.length] }));
    const sessions = (parsed.sessions ?? []).map(normalizeSession).filter((s) => s.id);
    const openProjectIds = (parsed.openProjectIds ?? []).filter((id) => id !== 'general');
    // Every session belongs to a project. One from the time of the "General" group moves into a
    // project named after its folder, so nothing the user had open is lost.
    for (const session of sessions) {
      if (session.projectId || session.routineId) continue;
      let project = projects.find((p) => p.path === session.cwd);
      if (!project) {
        project = { id: randomUUID(), name: path.basename(session.cwd) || session.cwd, path: session.cwd, color: PROJECT_COLORS[projects.length % PROJECT_COLORS.length] };
        projects.push(project);
      }
      session.projectId = project.id;
      if (!openProjectIds.includes(project.id)) openProjectIds.push(project.id);
      this.migrated = true;
    }
    return {
      version: 2,
      projects,
      sessions,
      selectedSessionId: parsed.selectedSessionId ?? null,
      openProjectIds,
      settings,
      runs: parsed.runs ?? [],
      plans,
    };
  }

  private write(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}
