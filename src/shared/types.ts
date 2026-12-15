export interface Project {
  id: string;
  name: string;
  path: string;
  /** One of PROJECT_COLORS; marks the project and its sessions wherever they are listed. */
  color: string;
}

/** The project id of a scheduled task that runs outside any project, and of its runs. */
export const NO_PROJECT = '';

/**
 * A session is a terminal in a folder. Claude Code may run in it: started by the app, or typed by
 * hand. The app learns about either through the session's hooks.
 */
export interface Session {
  id: string;
  /** A project's id. NO_PROJECT only for the run of a scheduled task without a project. */
  projectId: string;
  /** Set by the user. Empty means the title Claude gives the conversation is shown. */
  title: string;
  /** The last title Claude gave the conversation, kept so it shows before the session is back. */
  autoTitle: string;
  /** Set by the user. Empty means the ticket is read from the branch, unless `ticketOff`. */
  ticket: string;
  /** The user emptied the ticket: show none, not the one in the branch. A new worktree resets it. */
  ticketOff?: boolean;
  cwd: string;
  branch: string;
  worktree: boolean;
  /** The id of the Claude conversation last seen in this terminal; `claude --resume <id>` continues it. */
  claudeSessionId: string;
  /** True once a message was sent in that conversation, so there is something to resume. */
  hasConversation: boolean;
  /** True while Claude runs in the terminal. After a restart such a session gets its Claude back. */
  claudeActive: boolean;
  /** Set for a session a routine started. */
  routineId?: string;
  /**
   * A git worktree Claude works in from this terminal (it reads, writes or runs commands there),
   * when that is not the terminal's own folder. Empty when there is none.
   */
  workPath: string;
  createdAt: string;
  lastUsedAt: string;
}

/**
 * Not stored: what the terminal looks like right now.
 * `shell` is a terminal without Claude; `idle`, `working` and `blocked` are Claude's states.
 */
export type LiveStatus = 'sleeping' | 'shell' | 'working' | 'blocked' | 'idle' | 'exited';

export interface SessionView extends Session {
  status: LiveStatus;
  /** What to show as the session's name: the user's title, else Claude's, else the folder. */
  displayTitle: string;
  /** Finished work the user has not looked at yet. */
  unseen: boolean;
  /** Came back after the app was restarted and has not been opened since. */
  restored: boolean;
  /** Steps of a routine still waiting to be sent. */
  queued: number;
  /** The branch the session's folder is on right now; empty outside a repository. */
  gitBranch: string;
  /** The folder is a linked git worktree, not the repository's main checkout. */
  gitWorktree: boolean;
  /** The branch of `workPath`; empty without one. */
  workBranch: string;
  /** What Claude left running in the background when its last turn ended; null when nothing. */
  background: BackgroundWork | null;
}

/** Background work of one Claude, as its last Stop hook listed it (`background_tasks`). */
export interface BackgroundWork {
  /** Subagents still running: their descriptions. */
  agents: string[];
  /** Background tasks other than subagents still running (shell commands, monitors): their descriptions. */
  otherTasks: string[];
}

/** A Jira work item assigned to the user. */
export interface WorkTicket {
  key: string;
  summary: string;
  status: string;
  type: string;
  priority: string;
  url: string;
  /** ISO time. */
  updated: string;
}

export type BuildState = 'ok' | 'failed' | 'running' | 'none';

/** An open pull request the user wrote or is asked to review. */
export interface WorkPr {
  id: number;
  /** PROJECT/repo */
  repo: string;
  title: string;
  url: string;
  /** The source branch. */
  branch: string;
  /** The ticket key in the branch or the title. */
  ticket: string;
  author: string;
  approvals: number;
  reviewers: number;
  /** A reviewer asked for changes. */
  needsWork: boolean;
  openTasks: number;
  conflicted: boolean;
  build: BuildState;
  /** For a PR to review: what the user has done on it so far. */
  myStatus: 'approved' | 'needs-work' | 'unapproved' | '';
  /** ISO time of the last update. */
  updated: string;
}

/** What the app knows from Jira, Bitbucket and GitHub. `null` lists were never loaded. */
export interface WorkState {
  tickets: WorkTicket[] | null;
  prs: WorkPr[] | null;
  reviews: WorkPr[] | null;
  jira: { configured: boolean; error: string };
  bitbucket: { configured: boolean; error: string };
  /** GitHub through the `gh` CLI; its pull requests join the same lists as Bitbucket's. */
  github: { configured: boolean; error: string };
  /** ISO time of the last refresh; empty before the first. */
  updatedAt: string;
  loading: boolean;
}

/** One step of a pipeline: a turn of the one conversation the run holds. */
export interface PipelineStep {
  id: string;
  title: string;
  /** One line for the step's node: what it does. */
  description: string;
  /** What Claude is asked; `{input}`, `{ticket}`, `{summary}`, `{note}` and `{folder}` are filled in. */
  prompt: string;
}

/**
 * A pipeline: steps Claude runs one after another in one conversation, read-only, without a
 * terminal. The last step's answer is the overview.
 */
export interface Pipeline {
  id: string;
  name: string;
  description: string;
  /** What the run is given: its label and an example. */
  inputLabel: string;
  inputPlaceholder: string;
  /** The input is a Jira ticket: a key or a link, checked, and the overview can go to Jira. */
  ticketInput: boolean;
  /** Ends the overview's file name: `<input>-<suffix>.open.md`. */
  fileSuffix: string;
  steps: PipelineStep[];
  /** Shipped with the app; can be changed and reset. */
  builtIn: boolean;
  /** What a run needs to work well (a connector, a CLI), shown on its card; empty for none. */
  needs?: string;
}

/** One thing a research step did. */
export interface PlanEvent {
  kind: 'jira' | 'read' | 'search' | 'git' | 'shell' | 'other';
  /** Short, for the activity list: "Read SaleOfferHeadBaseAdapterImpl.java". */
  label: string;
  /** What it was done on: a file path, a ticket key, a search pattern. */
  target: string;
  /** ISO time. */
  at: string;
}

export interface PlanStep {
  /** The pipeline step's id. */
  name: string;
  title: string;
  description: string;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'stopped';
  startedAt: string;
  endedAt: string;
  toolCount: number;
  /** What the step did, oldest first (the last few hundred). */
  events: PlanEvent[];
}

/**
 * A research run: Claude, read-only and without a terminal, gathers what a ticket asks and where it
 * lives in the code, in one conversation over several steps, and writes an overview.
 */
export interface Plan {
  id: string;
  pipelineId: string;
  pipelineName: string;
  /** What the run was given, as typed: a ticket, a PR link, a build link, anything. */
  input: string;
  /** The ticket key in the input, if there is one; empty otherwise. */
  ticket: string;
  summary: string;
  projectId: string;
  cwd: string;
  /** Extra instructions from the user for this run. */
  note: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  steps: PlanStep[];
  /** The conversation the steps share; "Open in Claude Code" resumes it. */
  claudeSessionId: string;
  /** Where the overview was written; empty until it was. */
  overviewPath: string;
  /** The overview's folder is not ignored by git there. */
  overviewTracked: boolean;
  error: string;
  createdAt: string;
  endedAt: string;
  /** Finished and looked at. */
  seen: boolean;
}

export interface NewPlan {
  pipelineId: string;
  input: string;
  summary: string;
  projectId: string;
  note: string;
}

/** Credentials typed in Settings; an empty string keeps the stored one, `null` removes it. */
export interface Secrets {
  jiraToken?: string | null;
  bitbucketToken?: string | null;
}

export type Trigger = 'time' | 'vpn' | 'manual';

export interface Routine {
  id: string;
  name: string;
  description: string;
  /** A project's id, or NO_PROJECT to run in the folder for tasks without a project. */
  projectId: string;
  /** The first message of the session: free text, as long as needed. May be empty when there are steps. */
  instructions: string;
  /** Typed into the session after the instructions, one after another, each when the previous turn has ended. */
  steps: string[];
  trigger: Trigger;
  /** HH:MM, local time. */
  time: string;
  weekdaysOnly: boolean;
  enabled: boolean;
  /**
   * When the schedule was last set (ISO time), kept by the main process. A task whose time had
   * already passed when it was set waits for the next day instead of starting at once.
   */
  armedAt: string;
}

export interface RoutineRun {
  routineId: string;
  sessionId: string;
  startedAt: string;
  reason: 'time' | 'vpn' | 'manual' | 'missed';
}

export interface Settings {
  /** Skill invocations shown first in the skills panel, e.g. `/review`. */
  favoriteSkills: string[];
  notifications: boolean;
  /** A short sound when Claude finishes or needs you. */
  sound: boolean;
  theme: 'dark' | 'light' | 'system';
  /** A host that only resolves inside the company network; used for the VPN trigger and the status bar. */
  vpnHost: string;
  openAtLogin: boolean;
  /** Where scheduled tasks without a project run. */
  generalFolder: string;
  routines: Routine[];
  /** Set once macOS was asked whether the app may show notifications. */
  notificationsAsked: boolean;
  /** e.g. https://your-site.atlassian.net; empty turns the ticket list off. */
  jiraSite: string;
  jiraEmail: string;
  /** e.g. https://git.example.com (Bitbucket Data Center); empty turns the PR lists off. */
  bitbucketUrl: string;
  /** Load pull requests from GitHub with the `gh` CLI (its own login, no token here). */
  github: boolean;
  /** The pipelines Plans offers: the built-in ones (possibly changed) and the user's own. */
  pipelines: Pipeline[];
  /**
   * Read-only MCP tools a pipeline run may use on top of the built-in ones (files, git, Atlassian),
   * e.g. `mcp__jenkins__get_build`. The names depend on how the MCP servers are installed.
   */
  planTools: string[];
  /** Skills (by name) the toolbar menus offer: under Tickets and under PRs. */
  menuSkills: { ticket: string[]; pr: string[] };
}

export interface AppState {
  projects: Project[];
  sessions: SessionView[];
  selectedSessionId: string | null;
  openProjectIds: string[];
  settings: Settings;
  runs: RoutineRun[];
  vpn: boolean | null;
  work: WorkState;
  plans: Plan[];
  /** A newer build was installed over the running app; a restart picks it up. */
  updateReady: boolean;
  /** Which tokens are known, and where from; the tokens themselves never reach the window. */
  tokens: { jira: 'stored' | 'env' | ''; bitbucket: 'stored' | 'env' | '' };
}

export interface NewSession {
  projectId: string;
  title: string;
  ticket: string;
  branch: string;
  worktree: boolean;
  /** Start Claude in the terminal right away. */
  claude: boolean;
  /** Claude's first message. */
  prompt?: string;
  /** A folder of the project to open in, instead of the project's own (a worktree, for a split). */
  cwd?: string;
  /** Where the dialog came from, to fill it in: a Jira ticket. Not used by the main process. */
  fromTicket?: WorkTicket;
  /** An existing Claude conversation to continue in the new session, instead of starting a fresh one. */
  resumeId?: string;
}

/** A Claude Code conversation found on disk, in any folder Claude was used in. */
export interface ClaudeConversation {
  id: string;
  title: string;
  /** The folder it was last held in. */
  cwd: string;
  /** ISO time of its last change. */
  lastUsedAt: string;
  branch: string;
  /** Already in a Wranglr session. */
  open: boolean;
}

/** A conversation that mentions what was searched for. */
export interface ConversationHit extends ClaudeConversation {
  /** Up to three lines around the hits, from what was said in it. */
  snippets: string[];
  hits: number;
}

/** What an action answers: the new state, the session to show, or why it did not happen. */
export interface ActionResult {
  state: AppState;
  sessionId: string | null;
  error: string | null;
}

export interface GitChange {
  /** The two status letters of `git status`, trimmed: M, A, D, R, ?? … */
  status: string;
  path: string;
}

export interface GitInfo {
  ok: boolean;
  branch: string;
  lastCommit: string;
  ahead: number;
  behind: number;
  changes: GitChange[];
}

/** One line of `git log --graph`: the graph drawing, and the commit when the line has one. */
export interface GitLogLine {
  graph: string;
  commit?: {
    hash: string;
    short: string;
    author: string;
    /** ISO time. */
    date: string;
    subject: string;
    /** Branches and tags that point at it. */
    refs: string[];
  };
}

export interface GitText {
  text: string;
  /** True when the text was cut because it was too long to show. */
  truncated: boolean;
}

export interface Skill {
  /** What is typed to run it, e.g. `/review` or `/my-plugin:review-pr`. */
  invoke: string;
  name: string;
  description: string;
  /** Where it comes from: `personal`, or the plugin's name. */
  source: string;
  kind: 'skill' | 'command';
}

export interface RpApi {
  getState(): Promise<AppState>;
  /** Asks for a folder, adds it as a project and opens a terminal in it. */
  addProject(): Promise<ActionResult>;
  renameProject(id: string, name: string): Promise<AppState>;
  removeProject(id: string): Promise<AppState>;
  createSession(input: NewSession): Promise<ActionResult>;
  removeSession(id: string): Promise<AppState>;
  renameSession(id: string, title: string, ticket: string, ticketOff?: boolean): Promise<AppState>;
  selectSession(id: string): Promise<void>;
  startPlan(input: NewPlan): Promise<{ state: AppState; planId: string | null; error: string | null }>;
  stopPlan(id: string): Promise<void>;
  removePlan(id: string): Promise<AppState>;
  /** The overview a finished plan wrote, as Markdown; empty when there is none. */
  readPlanOverview(id: string): Promise<string>;
  markPlanSeen(id: string): void;
  /** The built-in pipelines as shipped, to reset a changed one. */
  defaultPipelines(): Promise<Pipeline[]>;
  /** Claude drafts a pipeline (name, input, steps) from a description in plain words; nothing is saved. */
  draftPipeline(description: string): Promise<{ pipeline: Omit<Pipeline, 'id' | 'builtIn'> | null; error: string | null }>;
  /** Posts a comment to a Jira ticket; answers why not, or ''. */
  postJiraComment(ticket: string, markdown: string): Promise<string>;
  /** Claude conversations whose text holds `query`, newest first, with a line around each hit. */
  searchConversations(query: string): Promise<ConversationHit[]>;
  /** Opens a file reference ("Foo.java:42", a path, relative to `base`) in IntelliJ; answers why not, or ''. */
  openInIde(base: string, ref: string): Promise<string>;
  /** Quits and opens the app again; every session comes back. */
  relaunch(): void;
  /** `process.platform` of the main process ('darwin', 'win32', ...). */
  platform: string;
  /** Windows: colours the title bar buttons drawn over the toolbar for the window's theme. */
  setChromeTheme(theme: 'dark' | 'light'): void;
  /** The clipboard's text (Windows terminals paste through this; macOS uses the Edit menu). */
  readClipboard(): Promise<string>;
  writeClipboard(text: string): void;
  /** Sets the worktree a session works in from a folder the user picks (`pick`), or forgets it. */
  setWorkPath(id: string, pick: boolean): Promise<ActionResult>;
  /** What the window shows; with Today on screen, finished sessions need no attention call. */
  setView(view: string): void;
  setOpenProjects(ids: string[]): Promise<void>;
  ensureRunning(id: string, cols: number, rows: number): Promise<string>;
  restart(id: string): Promise<void>;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  gitInfo(cwd: string): Promise<GitInfo>;
  /** What a change did to a file, as a unified diff. */
  gitDiff(cwd: string, change: GitChange): Promise<GitText>;
  /** The history of the branch the folder is on, everybody's commits, newest first. */
  gitLog(cwd: string): Promise<GitLogLine[]>;
  /** What one commit changed, as a unified diff. */
  gitShow(cwd: string, hash: string): Promise<GitText>;
  setProjectColor(id: string, color: string): Promise<AppState>;
  /** Every Claude conversation on this machine, newest first. */
  listConversations(): Promise<ClaudeConversation[]>;
  /** Opens a conversation in a new session, in the project of its folder; the folder becomes a project if it is none yet. */
  resumeConversation(conversation: ClaudeConversation): Promise<ActionResult>;
  /** Shows a notification and plays the sound, so the user can check both arrive. */
  testNotification(): Promise<void>;
  onChime(cb: (kind: 'done' | 'needs') => void): () => void;
  listSkills(): Promise<Skill[]>;
  saveSettings(settings: Settings, secrets?: Secrets): Promise<AppState>;
  /** Loads tickets and pull requests again now. */
  refreshWork(): Promise<void>;
  /** Opens a web page, or the Notifications pane of System Settings for 'notifications'. */
  openExternal(url: string): Promise<void>;
  runRoutine(id: string): Promise<ActionResult>;
  openPath(path: string): Promise<void>;
  onData(cb: (id: string, data: string) => void): () => void;
  onState(cb: (state: AppState) => void): () => void;
  onFocusSession(cb: (id: string) => void): () => void;
}
