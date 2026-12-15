import { SUBMIT_KEYS } from './platform';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type AppState, type Pipeline, type PipelineStep, type Plan, type PlanEvent, type PlanStep, type Settings } from '../shared/types';
import { ClaudeIcon, External, Folder, PipelineIcon, Play, Plus, Restart, Trash } from './Icons';
import { rp, ticketKey, timeAgo } from './rp';
import { ProjectTag } from './Views';
import { Modal } from './Dialogs';

/** A step's colour in the activity list, by its place in the pipeline. */
const stepTone = (plan: Plan, name: string) => `s-${Math.max(0, plan.steps.findIndex((s) => s.name === name)) % 4}`;
const stepTitle = (plan: Plan, name: string) => plan.steps.find((s) => s.name === name)?.title ?? name;

function seconds(from: string, to: string): string {
  if (!from) return '';
  const s = Math.max(0, Math.round(((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function StepIcon({ status }: { status: PlanStep['status'] }) {
  if (status === 'running') {
    return (
      <svg className="spin" width={18} height={18} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" fill="none" stroke="var(--spin-track)" strokeWidth="2" />
        <path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" fill="none" stroke="var(--yellow)" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (status === 'done') {
    return (
      <svg width={18} height={18} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="var(--green)" />
        <path d="M5.3 8.2l1.8 1.8 3.6-3.8" fill="none" stroke="var(--chrome)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === 'failed') {
    return (
      <svg width={18} height={18} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="var(--red)" />
        <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="var(--chrome)" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width={18} height={18} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="var(--dim)" strokeWidth="1.5" strokeDasharray={status === 'stopped' ? undefined : '2.2 2.2'} />
    </svg>
  );
}

/** One glyph per kind of action, in its own colour. */
function KindIcon({ kind }: { kind: PlanEvent['kind'] }) {
  const p = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  return (
    <span className={`kind k-${kind}`}>
      {kind === 'jira' ? (
        <svg {...p}>
          <path d="M8 1.8 14.2 8 8 14.2 1.8 8z" />
          <path d="M8 5.4 10.6 8 8 10.6 5.4 8z" />
        </svg>
      ) : kind === 'read' ? (
        <svg {...p}>
          <path d="M4 1.8h5.2L12.5 5v9.2H4z" />
          <path d="M9 1.8V5h3.5M6 8.5h4.5M6 11h4.5" />
        </svg>
      ) : kind === 'search' ? (
        <svg {...p}>
          <circle cx="7" cy="7" r="4.2" />
          <path d="M10.2 10.2 13.5 13.5" />
        </svg>
      ) : kind === 'git' ? (
        <svg {...p}>
          <circle cx="4.5" cy="4" r="1.6" />
          <circle cx="4.5" cy="12" r="1.6" />
          <circle cx="11.5" cy="6.5" r="1.6" />
          <path d="M4.5 5.6v4.8M11.5 8.1c0 2.4-3 2.4-5.6 3.6" />
        </svg>
      ) : kind === 'shell' ? (
        <svg {...p}>
          <path d="M3.5 5 6.5 8l-3 3M8.5 11.2h4" />
        </svg>
      ) : (
        <svg {...p}>
          <circle cx="8" cy="8" r="1.4" />
        </svg>
      )}
    </span>
  );
}

/** The three steps as nodes on a line that fills as the research moves on. */
function Stepper({ plan }: { plan: Plan }) {
  return (
    <section className="stepper" aria-label="Steps" style={{ gridTemplateColumns: `${'minmax(0, 1fr) '.repeat(Math.max(0, plan.steps.length - 1))}auto` }}>
      {plan.steps.map((s, i) => (
        <Fragment key={s.name}>
          <div className={`snode ${s.status}`}>
            <div className="snode-track">
              <div className="snode-dot">
                <StepIcon status={s.status} />
              </div>
              {/* The line to the next step: full once this one is done, flowing while the next runs. */}
              {i < plan.steps.length - 1 && (
                <div className={`snode-line${s.status === 'done' ? ' filled' : ''}${plan.steps[i + 1].status === 'running' ? ' flowing' : ''}`} aria-hidden="true" />
              )}
            </div>
            <div className="snode-text">
              <span className="snode-title">
                {i + 1}. {s.title}
              </span>
              <span className="snode-desc">{s.description}</span>
              <span className="snode-meta">
                {s.status === 'waiting' ? 'waiting' : `${seconds(s.startedAt, s.endedAt)}${s.toolCount ? ` · ${s.toolCount} actions` : ''}`}
              </span>
            </div>
          </div>
        </Fragment>
      ))}
    </section>
  );
}

function unique(events: PlanEvent[], kind: PlanEvent['kind']): string[] {
  return [...new Set(events.filter((e) => e.kind === kind && e.target).map((e) => e.target))];
}

/** The numbers of a run at a glance. */
function Stats({ plan }: { plan: Plan }) {
  const events = plan.steps.flatMap((s) => s.events ?? []);
  const items: [string, string | number][] = [
    ['Time', seconds(plan.createdAt, plan.status === 'running' ? '' : plan.endedAt || plan.createdAt)],
    ['Actions', events.length],
    ['Jira', unique(events, 'jira').length],
    ['Files read', unique(events, 'read').length],
    ['Searches', events.filter((e) => e.kind === 'search').length],
    ['git', events.filter((e) => e.kind === 'git').length],
  ];
  return (
    <section className="pstats" aria-label="In numbers">
      {items.map(([label, value]) => (
        <div key={label} className="pstat">
          <span className="pstat-value">{value}</span>
          <span className="pstat-label">{label}</span>
        </div>
      ))}
    </section>
  );
}

/** Everything the run did, in order, with the step it belonged to; follows the newest while it runs. */
function Activity({ plan }: { plan: Plan }) {
  const list = useRef<HTMLDivElement>(null);
  const rows = plan.steps.flatMap((s) => (s.events ?? []).map((e) => ({ ...e, step: s.name })));
  const running = plan.steps.find((s) => s.status === 'running');
  useEffect(() => {
    if (running && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows.length, running]);
  const offset = (at: string) => {
    const s = Math.max(0, Math.round((new Date(at).getTime() - new Date(plan.createdAt).getTime()) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  return (
    <section className="panel-card activity" aria-label="Activity">
      <h2 className="panel-card-title">Activity</h2>
      <div className="activity-list" ref={list}>
        {rows.length === 0 && !running && <p className="muted small-text">Nothing yet.</p>}
        {rows.map((r, i) => (
          <div key={i} className="act-row">
            <span className="act-time">{offset(r.at)}</span>
            <span className={`act-step ${stepTone(plan, r.step)}`}>{stepTitle(plan, r.step)}</span>
            <KindIcon kind={r.kind} />
            <span className="act-label" title={r.target || r.label}>
              {r.label}
            </span>
          </div>
        ))}
        {running && (
          <div className="act-row live">
            <span className="act-time">{offset(new Date().toISOString())}</span>
            <span className={`act-step ${stepTone(plan, running.name)}`}>{running.title}</span>
            <span className="live-dot" aria-hidden="true" />
            <span className="act-label muted">{running === plan.steps[plan.steps.length - 1] ? 'writing the overview…' : 'thinking…'}</span>
          </div>
        )}
      </div>
    </section>
  );
}

/** The tickets and files the research read: what the overview rests on. */
function LookedAt({ plan, jiraSite, onOpenFile }: { plan: Plan; jiraSite: string; onOpenFile(file: string): void }) {
  const events = plan.steps.flatMap((s) => s.events ?? []);
  const tickets = unique(events, 'jira');
  const files = unique(events, 'read');
  const rel = (f: string) => (f.startsWith(plan.cwd + '/') ? f.slice(plan.cwd.length + 1) : f.replace(/^\/Users\/[^/]+/, '~'));
  const site = jiraSite.replace(/\/+$/, '');
  return (
    <section className="panel-card looked" aria-label="What it read">
      <h2 className="panel-card-title">What it read</h2>
      <div className="looked-group">
        <span className="looked-head">
          <KindIcon kind="jira" /> Jira <span className="muted">{tickets.length}</span>
        </span>
        {tickets.length === 0 ? (
          <span className="muted small-text">none yet</span>
        ) : (
          <div className="looked-tickets">
            {tickets.map((t) => (
              <button key={t} className="ticket" onClick={() => site && void rp.openExternal(`${site}/browse/${t}`)} title="Open in Jira">
                {t}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="looked-group">
        <span className="looked-head">
          <KindIcon kind="read" /> Files <span className="muted">{files.length}</span>
        </span>
        {files.length === 0 ? (
          <span className="muted small-text">none yet</span>
        ) : (
          <ul className="looked-files">
            {files.slice(0, 60).map((f) => (
              <li key={f}>
                <button onClick={() => onOpenFile(f)} title={`${f}\nOpen the file`}>
                  <span className="lf-name">{f.split('/').pop()}</span>
                  <span className="lf-dir">{rel(f).split('/').slice(0, -1).join('/')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** A plan's state as the list shows it. */
function planIcon(plan: Plan) {
  const running = plan.steps.find((s) => s.status === 'running');
  return <StepIcon status={plan.status === 'running' ? (running ? 'running' : 'waiting') : plan.status} />;
}

/**
 * A `code` span that names a file: `src/a/b.ts`, `Foo.java:42`. Without a line, only names with a
 * common source extension count (a span like `settings.pipelines` is not a file); with a line
 * (`name.ext:42`), any extension does.
 */
const KNOWN_FILE = /^[\w$@.\-/]+\.(java|kt|kts|groovy|gradle|ts|tsx|js|jsx|mjs|cjs|go|rs|rb|py|php|cs|c|h|cpp|hpp|swift|xml|properties|sql|md|txt|json|ya?ml|toml|html|css|scss|vue|svelte|sh)$/i;
const FILE_WITH_LINE = /^[\w$@.\-/]+\.[a-z][a-z0-9]{0,11}:\d+(?:-\d+)?$/i;
const isFileRef = (text: string) => KNOWN_FILE.test(text) || FILE_WITH_LINE.test(text);

/**
 * Markdown from Claude, which read Jira and code other people wrote: rendered, then cleaned of
 * anything that could run. File references in code spans open in the IDE.
 */
function Markdown({ text, onFileRef }: { text: string; onFileRef(ref: string): void }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }) as string), [text]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelectorAll('code').forEach((c) => {
      if (c.parentElement?.tagName !== 'PRE' && isFileRef(c.textContent?.trim() ?? '')) {
        c.classList.add('file-ref');
        c.title = 'Open the file';
      }
    });
  }, [html]);
  return (
    <div
      ref={box}
      className="md"
      onClick={(e) => {
        const target = e.target as HTMLElement;
        const ref = target.closest('code.file-ref');
        if (ref) {
          onFileRef(ref.textContent?.trim() ?? '');
          return;
        }
        const a = target.closest('a');
        if (!a) return;
        e.preventDefault();
        const href = a.getAttribute('href') ?? '';
        if (/^https:\/\//.test(href)) void rp.openExternal(href);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function NewPlanForm({ state, defaultProject, prefill, onStarted, onEditPipeline }: { state: AppState; defaultProject: string; prefill: { pipelineId: string; input: string }; onStarted(id: string): void; onEditPipeline(id: string): void }) {
  // A new pipeline has no steps until they are generated or written: nothing to run yet.
  const pipelines = state.settings.pipelines.filter((p) => p.steps.length > 0);
  const [pipelineId, setPipelineId] = useState(prefill.pipelineId || pipelines[0]?.id || '');
  const [input, setInput] = useState(prefill.input);
  const [project, setProject] = useState(defaultProject || state.projects[0]?.id || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setInput(prefill.input);
    if (prefill.pipelineId) setPipelineId(prefill.pipelineId);
  }, [prefill.input, prefill.pipelineId]);
  const pipeline = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0];
  const key = ticketKey(input);
  const known = state.work.tickets?.find((t) => t.key === key);
  const ready = !!pipeline && !!project && (pipeline.ticketInput ? !!key : !!input.trim());
  const start = async () => {
    if (!pipeline) return;
    setBusy(true);
    setError('');
    const r = await rp.startPlan({ pipelineId: pipeline.id, input: pipeline.ticketInput ? key : input.trim(), summary: known?.summary ?? '', projectId: project, note });
    setBusy(false);
    if (r.error) setError(r.error);
    else if (r.planId) onStarted(r.planId);
  };
  return (
    <div className="page-inner narrow">
      <div className="hero">
        <div>
          <h1>Start a run</h1>
          <p className="muted">Claude works through the pipeline's steps in one conversation, read-only, and writes an overview. You can then open the whole run in Claude Code.</p>
        </div>
      </div>
      <div className="pipe-choice" role="radiogroup" aria-label="Pipeline">
        {pipelines.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={p.id === pipeline?.id} className={`pipe-card${p.id === pipeline?.id ? ' on' : ''}`} onClick={() => setPipelineId(p.id)}>
            <span className="pipe-card-name">{p.name}</span>
            <span className="pipe-card-desc">{p.description}</span>
            <span className="pipe-card-steps">{p.steps.map((s) => s.title).join(' → ')}</span>
            {p.needs && <span className="pipe-card-needs">Needs {p.needs}</span>}
          </button>
        ))}
      </div>
      <form
        className="form flat"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void start();
        }}
      >
        <label className="field-label" htmlFor="pticket">
          {pipeline?.inputLabel || 'Input'}
        </label>
        <input id="pticket" className="input mono" list={pipeline?.ticketInput ? 'my-tickets' : undefined} value={input} onChange={(e) => setInput(e.target.value)} placeholder={pipeline?.inputPlaceholder} autoFocus />
        {pipeline?.ticketInput && key && key !== input.trim() && <p className="help">Ticket {key}</p>}
        <datalist id="my-tickets">
          {(state.work.tickets ?? []).map((t) => (
            <option key={t.key} value={t.key}>
              {t.summary}
            </option>
          ))}
        </datalist>
        {pipeline?.ticketInput && known && <p className="help">{known.summary} · {known.status}</p>}
        <label className="field-label" htmlFor="pproject">
          Project (the code it reads)
        </label>
        <select id="pproject" className="input" value={project} onChange={(e) => setProject(e.target.value)}>
          {state.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label className="field-label" htmlFor="pnote">
          Anything to look at in particular <span className="muted">(optional)</span>
        </label>
        <textarea id="pnote" className="input area" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. compare with what PROJ-100 did" />
        {error && <p className="error">{error}</p>}
        <div className="plan-start">
          <span className="hint">
            Runs in the background, a few minutes; costs about one session.{' '}
            {pipeline && (
              <button type="button" className="link-btn inline" onClick={() => onEditPipeline(pipeline.id)}>
                Edit this pipeline
              </button>
            )}
          </span>
          <button type="submit" className="btn primary" disabled={busy || !ready}>
            <Play /> {busy ? 'Starting…' : 'Start'}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Steps being generated, per pipeline. Kept outside the editor: the editor is one component for
 * every pipeline, so its own state would show one pipeline's "Generating…" on all of them, and a
 * result arriving after the user moved on would land in whichever pipeline is open. A result waits
 * here until its pipeline's editor takes it into the draft.
 */
interface Generation {
  wish: string;
  busy: boolean;
  result?: Omit<Pipeline, 'id' | 'builtIn'>;
}
const generations = new Map<string, Generation>();
const generationListeners = new Set<() => void>();
let generationVersion = 0;
function setGeneration(id: string, change: Partial<Generation>): void {
  generations.set(id, { wish: '', busy: false, ...generations.get(id), ...change });
  generationVersion += 1;
  for (const listener of generationListeners) listener();
}
function useGenerations(): number {
  return useSyncExternalStore(
    (listener) => {
      generationListeners.add(listener);
      return () => generationListeners.delete(listener);
    },
    () => generationVersion,
  );
}
async function generateSteps(id: string, wish: string, onError: (text: string) => void): Promise<void> {
  setGeneration(id, { busy: true, result: undefined });
  const { pipeline, error } = await rp.draftPipeline(wish).catch((e: Error) => ({ pipeline: null, error: e.message }));
  if (error || !pipeline) {
    setGeneration(id, { busy: false });
    onError(error ?? 'Claude could not draft it.');
  } else setGeneration(id, { busy: false, result: pipeline });
}

/** The steps "write the steps yourself" starts from. */
const TEMPLATE_STEPS = (): PipelineStep[] => [
  { id: 'read', title: 'Read', description: 'What it reads', prompt: 'Read-only. Read {input} and the code it concerns in {folder}. {note}' },
  { id: 'write', title: 'Overview', description: 'The result, as Markdown', prompt: 'Write the result as Markdown and nothing else.' },
];

const newStep = (): PipelineStep => ({ id: `s-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, title: 'New step', description: '', prompt: '' });

/**
 * A pipeline's editor: its name, what it is given, and its steps in order, each with the prompt
 * Claude gets. Works on a copy; Save keeps it.
 */
function PipelineEditor({ pipeline, settings, onSave, onDone, onError }: { pipeline: Pipeline; settings: Settings; onSave(s: Settings): Promise<void>; onDone(nextId: string): void; onError(text: string): void }) {
  const [draft, setDraft] = useState<Pipeline>(() => JSON.parse(JSON.stringify(pipeline)));
  const [confirm, setConfirm] = useState<{ title: string; text: string; action: string; run(): void } | null>(null);
  // By content, not by object: every state push from the main process brings a new pipeline object,
  // and resetting on each one would throw away what the user typed or Claude generated.
  const stored = JSON.stringify(pipeline);
  useEffect(() => setDraft(JSON.parse(stored)), [stored]);
  const changed = JSON.stringify(draft) !== JSON.stringify(pipeline);
  const others = settings.pipelines.filter((p) => p.id !== pipeline.id);
  const setStep = (i: number, change: Partial<PipelineStep>) => setDraft({ ...draft, steps: draft.steps.map((s, j) => (j === i ? { ...s, ...change } : s)) });
  const move = (i: number, by: number) => {
    const steps = [...draft.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + by, 0, s);
    setDraft({ ...draft, steps });
  };
  const save = async (next: Pipeline[]) => onSave({ ...settings, pipelines: next });
  const valid = draft.name.trim() && draft.steps.length > 0 && draft.steps.every((s) => s.title.trim() && s.prompt.trim());
  useGenerations();
  const generation = generations.get(pipeline.id);
  const wish = generation?.wish ?? '';
  const setWish = (text: string) => setGeneration(pipeline.id, { wish: text });
  const drafting = !!generation?.busy;
  const [again, setAgain] = useState(false);
  useEffect(() => setAgain(false), [pipeline.id]);
  // A result for this pipeline, also one that arrived while another pipeline was open.
  useEffect(() => {
    const made = generation?.result;
    if (!made) return;
    setDraft((d) => (d.id === pipeline.id ? { ...d, ...made, id: d.id, builtIn: d.builtIn } : d));
    setGeneration(pipeline.id, { result: undefined });
    setAgain(false);
  }, [generation?.result, pipeline.id]);
  // No steps yet: the page is only the description box. The editor appears once there are steps.
  const empty = draft.steps.length === 0;
  const generate = () => void generateSteps(pipeline.id, wish, onError);
  const write = () => {
    if (!wish.trim() || drafting) return;
    if (empty) return void generate();
    setConfirm({
      title: 'Replace the steps?',
      text: 'Claude writes the name, the input and every step anew from your description. Nothing is saved until you press Save.',
      action: 'Generate',
      run: () => void generate(),
    });
  };
  const describe = (
    <section className={`section describe${empty ? ' first' : ''}`}>
      {!empty && <h2 className="section-title">Generate the steps again from a description</h2>}
      <textarea
        className="input area"
        rows={empty ? 7 : 3}
        value={wish}
        autoFocus={empty}
        onChange={(e) => setWish(e.target.value)}
        aria-label="Describe the pipeline"
        placeholder="What should it do? In your own words, in any language. For example: “Take a ticket, find which customers' code it touches, and say what to test for each customer.”"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            write();
          }
        }}
      />
      <div className="describe-row">
        <span className="muted small-text">{drafting ? 'Claude is writing the steps… (up to a minute)' : `Claude works out what the run is given and the steps; you can change all of it afterwards. ${SUBMIT_KEYS} generates too.`}</span>
        <button className={`btn${empty ? ' primary' : ' small'}`} disabled={!wish.trim() || drafting} onClick={write}>
          {drafting ? 'Generating…' : 'Generate'}
        </button>
      </div>
    </section>
  );
  if (empty)
    return (
      <div className="page-inner narrow pipe-editor">
        <div className="hero">
          <div className="grow">
            <h1>{draft.name}</h1>
            <p className="muted">Describe what you want; Claude makes the steps. You edit them afterwards and save.</p>
          </div>
        </div>
        {describe}
        <div className="pipe-actions">
          <button className="btn ghost small" onClick={() => setDraft({ ...draft, steps: TEMPLATE_STEPS() })}>
            Or write the steps yourself
          </button>
          <button
            className="btn danger ghost small"
            onClick={() =>
              setConfirm({
                title: `Delete "${pipeline.name}"?`,
                text: 'The pipeline is deleted; this cannot be undone.',
                action: 'Delete pipeline',
                run: async () => {
                  await save(others);
                  onDone('');
                },
              })
            }
          >
            <Trash /> Delete pipeline
          </button>
        </div>
        {confirm && (
          <Modal title={confirm.title} onClose={() => setConfirm(null)} width={460}>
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
      </div>
    );
  return (
    <div className="page-inner narrow pipe-editor">
      <div className="hero">
        <div className="grow">
          <input className="title-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Pipeline name" />
          <input className="desc-input" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} aria-label="Description" placeholder="What it is for, in one line" />
        </div>
        <button className="btn primary" disabled={!changed || !valid} onClick={() => void save(settings.pipelines.map((p) => (p.id === pipeline.id ? draft : p))).then(() => onDone(pipeline.id))} title={valid ? 'Keep the changes' : 'A name, and every step with a title and instructions'}>
          Save
        </button>
      </div>

      {again ? (
        describe
      ) : (
        <button className="btn ghost small start" onClick={() => setAgain(true)}>
          Generate the steps again from a description
        </button>
      )}

      <section className="section">
        <h2 className="section-title">What a run is given</h2>
        <div className="row-2">
          <input className="input" value={draft.inputLabel} onChange={(e) => setDraft({ ...draft, inputLabel: e.target.value })} aria-label="Input label" placeholder="Label, e.g. Ticket" />
          <input className="input mono" value={draft.inputPlaceholder} onChange={(e) => setDraft({ ...draft, inputPlaceholder: e.target.value })} aria-label="Input example" placeholder="An example" />
        </div>
        <label className="check inline">
          <input type="checkbox" checked={draft.ticketInput} onChange={(e) => setDraft({ ...draft, ticketInput: e.target.checked })} />
          <span>It is a Jira ticket (a key or a link): checked before the run, and the overview can be posted to it</span>
        </label>
        <div className="time-row">
          <label className="field-label" htmlFor="pfile">
            Overview file ends in
          </label>
          <input id="pfile" className="input mono time" value={draft.fileSuffix} onChange={(e) => setDraft({ ...draft, fileSuffix: e.target.value })} />
          <span className="muted small-text">docs/notes/&lt;input&gt;-{draft.fileSuffix || 'overview'}.open.md</span>
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">Steps · one conversation, read-only; the last step's answer is the overview</h2>
        <p className="help">In the instructions, {'{input}'}, {'{ticket}'}, {'{summary}'}, {'{note}'} and {'{folder}'} are filled in.</p>
        <ol className="pipe-steps">
          {draft.steps.map((s, i) => (
            <li key={s.id} className="pipe-step">
              <div className="pipe-step-head">
                <span className="step-no">{i + 1}</span>
                <input className="input small" value={s.title} onChange={(e) => setStep(i, { title: e.target.value })} aria-label={`Step ${i + 1} title`} placeholder="Title" />
                <input className="input small grow" value={s.description} onChange={(e) => setStep(i, { description: e.target.value })} aria-label={`Step ${i + 1} description`} placeholder="One line: what it does" />
                <button className="icon-btn small" aria-label={`Move step ${i + 1} up`} title="Up" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button className="icon-btn small" aria-label={`Move step ${i + 1} down`} title="Down" disabled={i === draft.steps.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button
                  className="icon-btn small"
                  aria-label={`Remove step ${i + 1}`}
                  title="Remove"
                  onClick={() =>
                    setConfirm({
                      title: `Remove step ${i + 1}, "${s.title}"?`,
                      text: 'Its instructions go with it. Nothing is saved until you press Save.',
                      action: 'Remove step',
                      run: () => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) }),
                    })
                  }
                >
                  <Trash />
                </button>
              </div>
              <textarea className="input area" rows={7} value={s.prompt} onChange={(e) => setStep(i, { prompt: e.target.value })} aria-label={`Step ${i + 1} instructions`} placeholder="What Claude should do in this step" />
            </li>
          ))}
        </ol>
        <button className="btn ghost small start" onClick={() => setDraft({ ...draft, steps: [...draft.steps, newStep()] })}>
          <Plus size={14} /> Add step
        </button>
      </section>

      <div className="pipe-actions">
        <button
          className="btn ghost small"
          onClick={async () => {
            const copy: Pipeline = { ...JSON.parse(JSON.stringify(draft)), id: `p-${Date.now().toString(36)}`, name: `${draft.name} (copy)`, builtIn: false };
            await save([...settings.pipelines, copy]);
            onDone(copy.id);
          }}
        >
          Duplicate
        </button>
        {pipeline.builtIn ? (
          <button
            className="btn danger ghost small"
            onClick={() =>
              setConfirm({
                title: `Reset "${pipeline.name}"?`,
                text: 'Its name, steps and instructions go back to how Wranglr ships them; your changes to it are lost.',
                action: 'Reset',
                run: async () => {
                  const shipped = (await rp.defaultPipelines()).find((p) => p.id === pipeline.id);
                  if (!shipped) return onError('No shipped version of it.');
                  await save(settings.pipelines.map((p) => (p.id === pipeline.id ? shipped : p)));
                  onDone(pipeline.id);
                },
              })
            }
          >
            <Restart size={13} /> Reset to the shipped one
          </button>
        ) : (
          <button
            className="btn danger ghost small"
            onClick={() =>
              setConfirm({
                title: `Delete "${pipeline.name}"?`,
                text: `The pipeline and its ${pipeline.steps.length} ${pipeline.steps.length === 1 ? 'step' : 'steps'} are deleted; this cannot be undone. Runs made with it stay in the list.`,
                action: 'Delete pipeline',
                run: async () => {
                  await save(others);
                  onDone('');
                },
              })
            }
          >
            <Trash /> Delete pipeline
          </button>
        )}
      </div>

      {confirm && (
        <Modal title={confirm.title} onClose={() => setConfirm(null)} width={460}>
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
    </div>
  );
}

/** The overview's short form for a Jira comment: In short and the plan, or the whole of it. */
function commentFrom(markdown: string, whole: boolean): string {
  if (whole) return markdown.trim();
  const sections = markdown.split(/\n(?=## )/);
  const keep = sections.filter((s) => /^## (In short|Proposed plan|Fix|Findings|Cause)\b/i.test(s.trim()));
  return (keep.length ? keep.join('\n') : markdown).trim();
}

/** Posting the overview to its ticket: shown first, editable, sent only on the second click. */
function PostToJira({ plan, overview, onClose, onDone, onError }: { plan: Plan; overview: string; onClose(): void; onDone(): void; onError(text: string): void }) {
  const [whole, setWhole] = useState(false);
  const [text, setText] = useState(() => commentFrom(overview, false));
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(commentFrom(overview, whole)), [whole, overview]);
  return (
    <Modal title={`Post to ${plan.ticket}`} onClose={onClose} width={720}>
      <div className="form">
        <div className="segmented" role="group" aria-label="What to post">
          <button type="button" className={!whole ? 'on' : ''} aria-pressed={!whole} onClick={() => setWhole(false)}>
            Short: in short and the plan
          </button>
          <button type="button" className={whole ? 'on' : ''} aria-pressed={whole} onClick={() => setWhole(true)}>
            The whole overview
          </button>
        </div>
        <textarea className="input area tall mono" rows={14} value={text} onChange={(e) => setText(e.target.value)} aria-label="Comment" />
        <p className="help">Posted as you, a comment on {plan.ticket}, everyone on the ticket sees it. Edit it here first if needed.</p>
        <div className="form-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || !text.trim()}
            onClick={async () => {
              setBusy(true);
              const why = await rp.postJiraComment(plan.ticket, text);
              setBusy(false);
              if (why) onError(why);
              else onDone();
            }}
          >
            {busy ? 'Posting…' : `Post to ${plan.ticket}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PlanDetail({
  plan,
  state,
  onOpenSession,
  onRerun,
  onRemoved,
  onError,
  onPosted,
}: {
  plan: Plan;
  state: AppState;
  onOpenSession(plan: Plan): void;
  onRerun(plan: Plan): void;
  onRemoved(): void;
  onError(text: string): void;
  onPosted(ticket: string): void;
}) {
  const [overview, setOverview] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [posting, setPosting] = useState(false);
  const [, tick] = useState(0);
  const project = state.projects.find((p) => p.id === plan.projectId);
  useEffect(() => {
    setOverview('');
    if (plan.overviewPath) void rp.readPlanOverview(plan.id).then(setOverview);
  }, [plan.id, plan.overviewPath]);
  useEffect(() => {
    if (plan.status !== 'running') {
      rp.markPlanSeen(plan.id);
      return;
    }
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [plan.id, plan.status]);
  const open = state.sessions.find((s) => s.claudeSessionId === plan.claudeSessionId);
  /** In IntelliJ, at its line; a reference it cannot place says why. */
  const openFile = async (ref: string) => {
    const why = await rp.openInIde(plan.cwd, ref);
    if (why) onError(why);
  };
  return (
    <div className="page-inner plan-page">
      <div className="hero">
        <div>
          <h1 className="plan-title">
            {plan.ticket && <span className="ticket big">{plan.ticket}</span>} {plan.summary || (plan.ticket ? plan.pipelineName : plan.input.replace(/^https?:\/\/[^/]+\//, ''))}
          </h1>
          <p className="muted">
            <PipelineIcon size={13} /> {plan.pipelineName} · {plan.status === 'running' ? 'running' : plan.status} · started {timeAgo(plan.createdAt)}
            {project && (
              <>
                {' · '}
                <ProjectTag project={project} />
              </>
            )}
          </p>
        </div>
        {plan.status === 'running' ? (
          <button className="btn" onClick={() => setConfirmStop(true)}>
            Stop
          </button>
        ) : (
          <>
            <button className="btn ghost" onClick={() => onRerun(plan)} title="A new run with the same pipeline, input, project and note">
              <Restart size={14} /> Run again
            </button>
            {plan.ticket && overview && (
              <button className="btn ghost" onClick={() => setPosting(true)} title={`Post the overview as a comment on ${plan.ticket}; you see it first`}>
                <External size={13} /> Post to Jira
              </button>
            )}
            <button className="btn primary" onClick={() => onOpenSession(plan)} disabled={plan.status === 'failed' && !plan.steps[0].toolCount} title={open ? 'It is open in a session: go there' : 'A session that continues this research, with everything it read'}>
              <ClaudeIcon size={14} /> {open ? 'Go to its session' : 'Open in Claude Code'}
            </button>
          </>
        )}
      </div>

      {/* On a wide screen two columns: how the run went on the left, the overview on the right. */}
      <div className="plan-layout">
        <div className="plan-main">
          <Stepper plan={plan} />
          <Stats plan={plan} />
          {plan.error && <p className="error">{plan.error}</p>}
          <div className="plan-grid">
            <Activity plan={plan} />
            <LookedAt plan={plan} jiraSite={state.settings.jiraSite} onOpenFile={(f) => openFile(f)} />
          </div>
        </div>
        <div className="plan-side">
          {plan.overviewPath && (
            <div className="plan-file">
              <button className="chip folder" onClick={() => void rp.openPath(plan.overviewPath)} title="Open the file">
                <Folder size={14} /> <span className="chip-text">{plan.overviewPath.replace(/^\/Users\/[^/]+/, '~')}</span>
              </button>
              {plan.overviewTracked && <span className="status-pill st-bad">not ignored by git here: do not commit it by accident</span>}
            </div>
          )}
          {overview ? (
            <Markdown text={overview} onFileRef={(ref) => openFile(ref)} />
          ) : plan.status === 'running' ? (
            <div className="md md-waiting">
              <p className="muted">The overview appears here when the last step is done.</p>
            </div>
          ) : null}
        </div>
      </div>

      <button className="btn danger ghost small start" onClick={() => setConfirmRemove(true)}>
        <Trash /> Remove from the list <span className="muted">(the file stays)</span>
      </button>
      {posting && <PostToJira plan={plan} overview={overview} onClose={() => setPosting(false)} onError={onError} onDone={() => (setPosting(false), onPosted(plan.ticket))} />}
      {confirmStop && (
        <Modal title="Stop this run?" onClose={() => setConfirmStop(false)} width={440}>
          <div className="form">
            <p className="confirm-text">The step that runs ends now and the steps after it do not run. What was done so far stays; Run again starts over.</p>
            <div className="form-actions">
              <button className="btn ghost" onClick={() => setConfirmStop(false)}>
                Cancel
              </button>
              <button
                className="btn danger"
                autoFocus
                onClick={() => {
                  setConfirmStop(false);
                  void rp.stopPlan(plan.id);
                }}
              >
                Stop
              </button>
            </div>
          </div>
        </Modal>
      )}
      {confirmRemove && (
        <Modal title={`Remove the run of ${plan.ticket || plan.pipelineName}?`} onClose={() => setConfirmRemove(false)} width={480}>
          <div className="form">
            <p className="confirm-text">
              {plan.status === 'running' ? 'It is still running and stops now. ' : ''}
              Its steps, activity and numbers leave the list; this cannot be undone.
              {plan.overviewPath ? ' The overview file stays where it is.' : ''} The conversation stays resumable from Resume.
            </p>
            <div className="form-actions">
              <button className="btn ghost" onClick={() => setConfirmRemove(false)}>
                Cancel
              </button>
              <button
                className="btn danger"
                autoFocus
                onClick={async () => {
                  setConfirmRemove(false);
                  await rp.removePlan(plan.id);
                  onRemoved();
                }}
              >
                Remove
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function PlansView({
  state,
  currentProject,
  prefill,
  focusId,
  onFocus,
  onSaveSettings,
  onOpenSession,
  onError,
  onToast,
}: {
  state: AppState;
  onError(text: string): void;
  onToast(text: string): void;
  currentProject: string;
  /** What to start, from the Tickets menu: a pipeline and its input. */
  prefill: { pipelineId: string; input: string };
  /** A run's id, `pipe:<id>` for a pipeline's editor, or empty for the form of a new run. */
  focusId: string;
  onFocus(id: string): void;
  onSaveSettings(s: Settings): Promise<void>;
  onOpenSession(plan: Plan): void;
}) {
  useGenerations();
  const editing =focusId.startsWith('pipe:') ? state.settings.pipelines.find((p) => `pipe:${p.id}` === focusId) : undefined;
  const selected = state.plans.find((p) => p.id === focusId);
  const addPipeline = async () => {
    const id = `p-${Date.now().toString(36)}`;
    const fresh: Pipeline = {
      id,
      name: 'New pipeline',
      description: '',
      inputLabel: 'Input',
      inputPlaceholder: 'What the run is given',
      ticketInput: false,
      fileSuffix: 'overview',
      builtIn: false,
      // Empty: the editor first asks for a description and generates the steps from it.
      steps: [],
    };
    await onSaveSettings({ ...state.settings, pipelines: [...state.settings.pipelines, fresh] });
    onFocus(`pipe:${id}`);
  };
  return (
    <div className="routines">
      <div className="routine-list">
        <div className="rail-head">
          <span>Runs</span>
          <button className="icon-btn small" aria-label="New run" title="New run" onClick={() => onFocus('')}>
            <Plus size={14} />
          </button>
        </div>
        {state.plans.length === 0 && <p className="muted small-text pad">No runs yet.</p>}
        {state.plans.map((p) => (
          <button key={p.id} className={`routine-item${p.id === focusId ? ' on' : ''}`} onClick={() => onFocus(p.id)}>
            <span className="routine-icon">
              {planIcon(p)}
              {!p.seen && p.status !== 'running' && <span className="badge-dot" />}
            </span>
            <span className="session-text">
              <span className="session-title">
                {p.ticket ? <span className="mono">{p.ticket}</span> : null} {p.summary || (p.ticket ? '' : p.input.replace(/^https?:\/\/[^/]+\//, ''))}
              </span>
              <span className="session-sub">
                {p.pipelineName} · {p.status} · {timeAgo(p.createdAt)}
              </span>
            </span>
          </button>
        ))}
        <div className="rail-head spaced">
          <span>Pipelines</span>
          <button className="icon-btn small" aria-label="New pipeline" title="New pipeline" onClick={() => void addPipeline()}>
            <Plus size={14} />
          </button>
        </div>
        {state.settings.pipelines.map((p) => (
          <button key={p.id} className={`routine-item${`pipe:${p.id}` === focusId ? ' on' : ''}`} onClick={() => onFocus(`pipe:${p.id}`)}>
            <span className="routine-icon">
              <PipelineIcon />
            </span>
            <span className="session-text">
              <span className="session-title">{p.name}</span>
              <span className="session-sub">
                {generations.get(p.id)?.busy ? 'Generating…' : generations.get(p.id)?.result ? 'Steps ready, not saved' : p.steps.length ? `${p.steps.length} ${p.steps.length === 1 ? 'step' : 'steps'}` : 'No steps yet'}
                {p.builtIn ? ' · built in' : ''}
              </span>
            </span>
          </button>
        ))}
      </div>
      <div className="page">
        {editing ? (
          <PipelineEditor pipeline={editing} settings={state.settings} onSave={onSaveSettings} onDone={(id) => onFocus(id ? `pipe:${id}` : '')} onError={onError} />
        ) : !selected ? (
          <NewPlanForm state={state} defaultProject={currentProject} prefill={prefill} onStarted={onFocus} onEditPipeline={(id) => onFocus(`pipe:${id}`)} />
        ) : (
          <PlanDetail
            plan={selected}
            state={state}
            onOpenSession={onOpenSession}
            onRerun={async (p) => {
              const r = await rp.startPlan({ pipelineId: p.pipelineId, input: p.input, summary: p.summary, projectId: p.projectId, note: p.note });
              if (r.error) onError(r.error);
              else if (r.planId) onFocus(r.planId);
            }}
            onRemoved={() => onFocus('')}
            onError={onError}
            onPosted={(ticket) => onToast(`Posted to ${ticket}`)}
          />
        )}
      </div>
    </div>
  );
}
