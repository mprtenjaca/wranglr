import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { Pipeline, Plan, PlanEvent } from '../shared/types';
import { childEnv } from './terminals';

/** A step that runs longer than this is stopped. */
const STEP_TIMEOUT_MS = 20 * 60_000;
/** How many of a step's tool calls are kept. */
const EVENTS_KEPT = 300;

/**
 * What a research step may use: reading files, searching, read-only git, and Jira and Confluence
 * through the Atlassian connector. `dontAsk` refuses everything else without asking, and the
 * writing tools are refused outright on top of that.
 */
const ALLOWED_TOOLS = [
  'Read',
  'Grep',
  'Glob',
  'ToolSearch',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git blame:*)',
  'Bash(git grep:*)',
  'Bash(git diff:*)',
  'Bash(git ls-files:*)',
  'Bash(git branch:*)',
  'Bash(rg:*)',
  'Bash(grep:*)',
  'Bash(find:*)',
  'Bash(ls:*)',
  'Bash(wc:*)',
  'Bash(head:*)',
  'Bash(git fetch:*)',
  // GitHub CLI: reading subcommands only (not `gh api`, which can also write).
  'Bash(gh pr view:*)',
  'Bash(gh pr diff:*)',
  'Bash(gh pr checks:*)',
  'Bash(gh pr list:*)',
  'Bash(gh issue view:*)',
  'Bash(gh issue list:*)',
  'Bash(gh run view:*)',
  'Bash(gh run list:*)',
  'Bash(gh repo view:*)',
  'Bash(gh search:*)',
  'mcp__claude_ai_Atlassian_MCP__getJiraIssue',
  'mcp__claude_ai_Atlassian_MCP__searchJiraIssuesUsingJql',
  'mcp__claude_ai_Atlassian_MCP__listJiraIssueComments',
  'mcp__claude_ai_Atlassian_MCP__getConfluenceContent',
  'mcp__claude_ai_Atlassian_MCP__searchConfluence',
  'mcp__claude_ai_Atlassian_MCP__search',
];
const DENIED_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

/** The claude a login shell finds, so a Finder-opened app runs the same one as the terminals. */
let claudeBin: Promise<string> | null = null;
function findClaude(): Promise<string> {
  if (process.env.RP_CLAUDE_BIN) return Promise.resolve(process.env.RP_CLAUDE_BIN);
  claudeBin ??= new Promise((resolve) => {
    if (process.platform === 'win32') {
      // `where` lists every match, one per line; the first is the one a terminal would run.
      // A native claude.exe first: Node cannot spawn the npm install's claude.cmd without a shell.
      execFile('where', ['claude'], { env: childEnv(), timeout: 8000, windowsHide: true }, (_err, out) => {
        const found = (out ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        resolve(found.find((f) => /\.exe$/i.test(f)) ?? found[0] ?? 'claude');
      });
      return;
    }
    execFile('/bin/zsh', ['-ilc', 'printf "__WRANGLR_CLAUDE__%s" "$(command -v claude)"'], { windowsHide: true, env: childEnv(), timeout: 8000 }, (_err, out) => {
      const at = (out ?? '').lastIndexOf('__WRANGLR_CLAUDE__');
      resolve(at < 0 ? 'claude' : out.slice(at + 18).trim() || 'claude');
    });
  });
  return claudeBin;
}

/** A tool call as one event of the activity list: its kind, a short line, and what it touched. */
function describeTool(name: string, input: Record<string, unknown>): Omit<PlanEvent, 'at'> {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const short = name.replace(/^mcp__.*__/, '');
  if (name === 'Read') return { kind: 'read', label: `Read ${path.basename(s(input.file_path))}`, target: s(input.file_path) };
  if (name === 'Grep') return { kind: 'search', label: `Search ${s(input.pattern)}`.slice(0, 100), target: s(input.pattern) };
  if (name === 'Glob') return { kind: 'search', label: `Find ${s(input.pattern)}`.slice(0, 100), target: s(input.pattern) };
  if (name === 'Bash') {
    const cmd = s(input.command).split('\n')[0];
    return { kind: /^\s*git\b/.test(cmd) ? 'git' : 'shell', label: cmd.slice(0, 100), target: cmd };
  }
  if (name === 'ToolSearch') return { kind: 'other', label: 'Loads the Jira tools', target: '' };
  if (/Jira/i.test(name)) {
    const key = s(input.issueIdOrKey);
    return { kind: 'jira', label: key ? `${short === 'listJiraIssueComments' ? 'Comments of' : 'Reads'} ${key}` : `Searches Jira: ${s(input.jql)}`.slice(0, 100), target: key };
  }
  if (name.includes('bitbucket')) {
    const pr = input.pullRequestId ?? input.prId ?? input.id;
    return { kind: 'other', label: `Bitbucket ${short.replace(/^bitbucket_/, '')}${pr ? ` #${pr}` : ''}`.slice(0, 100), target: '' };
  }
  if (name.startsWith('mcp__jenkins')) return { kind: 'other', label: `Jenkins ${short}${input.number ? ` #${input.number}` : ''}`.slice(0, 100), target: '' };
  if (name.includes('sonarqube')) return { kind: 'other', label: `Sonar ${short}`.slice(0, 100), target: '' };
  if (/Confluence|search/i.test(name)) return { kind: 'jira', label: `Confluence: ${s(input.cql) || s(input.query) || s(input.pageId) || short}`.slice(0, 100), target: '' };
  return { kind: 'other', label: short, target: '' };
}

function fill(template: string, plan: Plan): string {
  return template
    .replaceAll('{input}', plan.input)
    .replaceAll('{ticket}', plan.ticket || plan.input)
    .replaceAll('{summary}', plan.summary || 'no title given')
    .replaceAll('{note}', plan.note ? `The user adds: ${plan.note}` : '')
    .replaceAll('{folder}', plan.cwd);
}

/** What a pipeline drafted from a description holds; the editor puts it into the draft. */
export type DraftedPipeline = Pick<Pipeline, 'name' | 'description' | 'inputLabel' | 'inputPlaceholder' | 'ticketInput' | 'fileSuffix' | 'steps'>;

const DRAFT_TIMEOUT_MS = 3 * 60_000;

function draftPrompt(description: string, example: Pipeline): string {
  const shape = (p: Pipeline) => ({
    name: p.name,
    description: p.description,
    inputLabel: p.inputLabel,
    inputPlaceholder: p.inputPlaceholder,
    ticketInput: p.ticketInput,
    fileSuffix: p.fileSuffix,
    steps: p.steps.map((s) => ({ title: s.title, description: s.description, prompt: s.prompt })),
  });
  return `Design a Wranglr pipeline from the user's description below. Answer with one JSON object and nothing else: no code fence, no text before or after it.

What a pipeline is: a few steps that Claude Code runs one after another in one headless conversation, read-only, in the folder of a project. Each step's prompt is one turn; the answer of the last step is the overview, saved as docs/notes/<input>-<fileSuffix>.open.md and shown rendered.

At run time Claude may only read: files, search, read-only git (log, show, blame, grep, diff, fetch), Jira and Confluence (Atlassian MCP), the reading commands of the GitHub CLI (gh pr view/diff/checks, gh issue view/list, gh run view/list, gh search), and the reading tools of any other MCP server the user allowed in Settings (code review, builds, quality gates, ...). It cannot edit files, post anything or run builds; a step must not ask for that.

In a step's prompt these placeholders are filled in: {input} what the run is given; {ticket} the Jira key when the input is a ticket; {summary} the ticket's title; {note} an extra remark the user may type when starting the run (put it in the first step); {folder} the project folder.

Rules:
- Two to five steps. The first gathers (and contains {input} and {note}), the middle ones check or analyse, the last writes the overview.
- The last step's prompt starts with "Write the ... as Markdown and nothing else." and gives the headings of the overview.
- Every prompt says it is read-only where that matters, names the tools to use, and asks for exact file:line references, ticket keys and quotes.
- ticketInput is true only when the run is always given a Jira ticket (key or link); then use {ticket} and {summary}.
- fileSuffix: one lowercase word, e.g. "research".
- Step titles: one or two words. Step and pipeline descriptions: one short line.
- Write everything in English, whatever language the description is in.

The JSON object has exactly these keys: ${JSON.stringify(Object.keys(shape(example)))}; each step has "title", "description" and "prompt".

An example of a good pipeline, in this format:
${JSON.stringify(shape(example), null, 1)}

The user's description:
${description.trim()}`;
}

/** Takes the JSON object out of an answer, with or without a code fence around it. */
function parseDraft(answer: string): DraftedPipeline {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('Claude did not answer with a pipeline. Try a clearer description.');
  const o = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v.trim() : fallback);
  const steps = (Array.isArray(o.steps) ? o.steps : [])
    .map((s: Record<string, unknown>, i: number) => ({
      id: `s-${Date.now().toString(36)}${i}`,
      title: str(s?.title),
      description: str(s?.description),
      prompt: str(s?.prompt),
    }))
    .filter((s) => s.title && s.prompt);
  if (!steps.length) throw new Error('Claude answered without steps. Try a clearer description.');
  return {
    name: str(o.name, 'New pipeline') || 'New pipeline',
    description: str(o.description),
    inputLabel: str(o.inputLabel, 'Input') || 'Input',
    inputPlaceholder: str(o.inputPlaceholder),
    ticketInput: o.ticketInput === true,
    fileSuffix: str(o.fileSuffix, 'overview').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'overview',
    steps,
  };
}

/**
 * Drafts a pipeline from a description in plain words: one headless Claude turn without tools and
 * without a saved conversation (it would show up under Resume and in the search otherwise).
 */
export async function draftPipeline(description: string, example: Pipeline, cwd: string): Promise<DraftedPipeline> {
  if (!description.trim()) throw new Error('Describe first what the pipeline should do.');
  const bin = await findClaude();
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--permission-mode', 'dontAsk', '--tools', ''];
  const child = spawn(bin, args, { cwd, env: childEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.end(draftPrompt(description, example));
  let result = '';
  let failure = '';
  let stderr = '';
  child.stderr.on('data', (d) => {
    if (stderr.length < 4000) stderr += d.toString();
  });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const event = JSON.parse(line) as { type?: string; is_error?: boolean; result?: string; subtype?: string };
      if (event.type !== 'result') return;
      if (event.is_error || (event.subtype && event.subtype !== 'success')) failure = event.result || event.subtype || 'Claude could not draft it';
      else result = event.result ?? '';
    } catch {
      // not a JSON line
    }
  });
  const timer = setTimeout(() => child.kill('SIGTERM'), DRAFT_TIMEOUT_MS);
  const code: number | null = await new Promise((resolve) => {
    child.on('close', (c) => resolve(c));
    child.on('error', (e) => {
      failure = `could not start claude: ${e.message}`;
      resolve(-1);
    });
  });
  clearTimeout(timer);
  if (failure) throw new Error(failure);
  if (code !== 0) throw new Error(stderr.trim().split('\n').pop() || `claude ended with code ${code}`);
  return parseDraft(result);
}

interface Deps {
  get(id: string): Plan | undefined;
  update(id: string, change: (plan: Plan) => void): void;
  onFinish(plan: Plan): void;
  /** Extra read-only tools from Settings (MCP tool names), allowed on top of ALLOWED_TOOLS. */
  extraTools(): string[];
}

/** A file name part from free text: a ticket key, "PR-42", a build. */
function slug(text: string): string {
  const pr = /pull-requests\/(\d+)/.exec(text);
  const repo = /repos\/([^/]+)/.exec(text);
  if (pr) return `PR-${repo ? `${repo[1]}-` : ''}${pr[1]}`;
  const build = /job\/([^/]+)\/(\d+)/.exec(text);
  if (build) return `${build[1]}-${build[2]}`;
  return text.trim().replace(/^https?:\/\/[^/]+\//, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'run';
}

export class PlanRunner {
  private procs = new Map<string, ChildProcess>();
  private stopped = new Set<string>();

  constructor(private readonly deps: Deps) {}

  isRunning(id: string): boolean {
    return this.procs.has(id);
  }

  stop(id: string): void {
    this.stopped.add(id);
    this.procs.get(id)?.kill('SIGTERM');
  }

  stopAll(): void {
    for (const id of this.procs.keys()) this.stop(id);
  }

  /**
   * Runs the pipeline's steps one after another in one conversation; the last one's answer is the
   * overview. The pipeline is taken as it was when the run started: editing it later changes no run.
   */
  async run(id: string, pipeline: Pipeline): Promise<void> {
    this.stopped.delete(id);
    for (const [index, pstep] of pipeline.steps.entries()) {
      const name = pstep.id;
      const plan = this.deps.get(id);
      if (!plan) return;
      const step = (p: Plan) => p.steps.find((s) => s.name === name)!;
      this.deps.update(id, (p) => {
        Object.assign(step(p), { status: 'running', startedAt: new Date().toISOString(), endedAt: '', toolCount: 0, events: [] });
      });
      let answer = '';
      try {
        answer = await this.runStep(plan, fill(pstep.prompt, plan), index === 0, (event) =>
          this.deps.update(id, (p) => {
            const st = step(p);
            st.toolCount += 1;
            st.events = [...(st.events ?? []), { ...event, at: new Date().toISOString() }].slice(-EVENTS_KEPT);
          }),
        );
      } catch (e) {
        const stopped = this.stopped.has(id);
        this.deps.update(id, (p) => {
          Object.assign(step(p), { status: stopped ? 'stopped' : 'failed', endedAt: new Date().toISOString() });
          for (const s of p.steps) if (s.status === 'waiting') s.status = 'stopped';
          p.status = stopped ? 'stopped' : 'failed';
          p.error = stopped ? '' : String((e as Error).message ?? e);
          p.endedAt = new Date().toISOString();
        });
        this.deps.onFinish(this.deps.get(id)!);
        return;
      }
      this.deps.update(id, (p) => {
        Object.assign(step(p), { status: 'done', endedAt: new Date().toISOString() });
      });
      if (index === pipeline.steps.length - 1) await this.writeOverview(id, answer, pipeline.fileSuffix);
    }
    this.deps.update(id, (p) => {
      p.status = 'done';
      p.endedAt = new Date().toISOString();
    });
    this.deps.onFinish(this.deps.get(id)!);
  }

  private async runStep(plan: Plan, prompt: string, first: boolean, onTool: (event: Omit<PlanEvent, 'at'>) => void): Promise<string> {
    const bin = await findClaude();
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'dontAsk',
      ...(first ? ['--session-id', plan.claudeSessionId] : ['--resume', plan.claudeSessionId]),
      '--allowedTools',
      ...ALLOWED_TOOLS,
      ...this.deps.extraTools(),
      '--disallowedTools',
      ...DENIED_TOOLS,
    ];
    const child = spawn(bin, args, { windowsHide: true, cwd: plan.cwd, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    this.procs.set(plan.id, child);
    // The prompt goes on standard input: the tool lists above would swallow a prompt argument.
    child.stdin.end(prompt);
    let result = '';
    let failure = '';
    let stderr = '';
    child.stderr.on('data', (d) => {
      if (stderr.length < 4000) stderr += d.toString();
    });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const event = JSON.parse(line) as {
          type?: string;
          is_error?: boolean;
          result?: string;
          subtype?: string;
          message?: { content?: { type?: string; name?: string; input?: Record<string, unknown> }[] };
        };
        if (event.type === 'assistant') {
          for (const block of event.message?.content ?? []) if (block.type === 'tool_use' && block.name) onTool(describeTool(block.name, block.input ?? {}));
        } else if (event.type === 'result') {
          if (event.is_error || (event.subtype && event.subtype !== 'success')) failure = event.result || event.subtype || 'the step failed';
          else result = event.result ?? '';
        }
      } catch {
        // not a JSON line
      }
    });
    const timer = setTimeout(() => child.kill('SIGTERM'), STEP_TIMEOUT_MS);
    const code: number | null = await new Promise((resolve) => {
      child.on('close', (c) => resolve(c));
      child.on('error', (e) => {
        failure = `could not start claude: ${e.message}`;
        resolve(-1);
      });
    });
    clearTimeout(timer);
    this.procs.delete(plan.id);
    if (this.stopped.has(plan.id)) throw new Error('stopped');
    if (failure) throw new Error(failure);
    if (code !== 0) throw new Error(stderr.trim().split('\n').pop() || `claude ended with code ${code}`);
    return result;
  }

  /** Into the project's docs/notes, where /catchup and the sessions find it. */
  private async writeOverview(id: string, markdown: string, suffix: string): Promise<void> {
    const plan = this.deps.get(id);
    if (!plan || !markdown.trim()) return;
    const file = path.join(plan.cwd, 'docs', 'notes', `${plan.ticket || slug(plan.input)}-${slug(suffix || 'overview')}.open.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, markdown.trim() + '\n');
    const ignored = await new Promise<boolean>((resolve) => execFile('git', ['-C', plan.cwd, 'check-ignore', '-q', file], { windowsHide: true, env: childEnv() }, (err) => resolve(!err)));
    const inRepo = await new Promise<boolean>((resolve) => execFile('git', ['-C', plan.cwd, 'rev-parse', '--git-dir'], { windowsHide: true, env: childEnv() }, (err) => resolve(!err)));
    this.deps.update(id, (p) => {
      p.overviewPath = file;
      p.overviewTracked = inRepo && !ignored;
    });
  }
}
