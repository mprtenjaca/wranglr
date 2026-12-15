import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type { BuildState, Secrets, Settings, WorkPr, WorkState, WorkTicket } from '../shared/types';
import { safeStorage } from 'electron';
import { loadGithubPrs } from './github';
import { childEnv } from './terminals';

/** How long one call to Jira or Bitbucket may take; Bitbucket is unreachable off the VPN. */
const TIMEOUT_MS = 12_000;
/** Every ticket assigned to the user that is not closed (Closed, Done and the like share the Done category). */
const TICKET_JQL = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';

/**
 * List order: "In Progress" first, then the other started statuses (review, test, on hold, ...),
 * then Ready, then the rest of the not-started ones (Open, To Do); newest first within each.
 * `category` is Jira's status category key: `indeterminate` for started, `new` for not started.
 */
function statusRank(status: string, category: string): number {
  const s = status.toLowerCase();
  if (s.includes('progress')) return 0;
  if (category === 'indeterminate') return 1;
  if (s.includes('ready')) return 2;
  return 3;
}

type TokenSource = 'stored' | 'env' | '';

function emptyState(): WorkState {
  return {
    tickets: null,
    prs: null,
    reviews: null,
    jira: { configured: false, error: '' },
    bitbucket: { configured: false, error: '' },
    github: { configured: false, error: '' },
    updatedAt: '',
    loading: false,
  };
}

/** Runs a short command and answers its output, or '' when it fails. */
function run(cmd: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, env: childEnv(), timeout }, (err, stdout) => resolve(err ? '' : stdout));
  });
}

/** How long the login shell may take to hand over the tokens: right after a boot it can be slow. */
const SHELL_TIMEOUT_MS = 20_000;
/** When to ask a login shell again that did not answer, and how often in a row (then every regular round). */
const SHELL_RETRY_MS = 30_000;
const SHELL_RETRIES = 10;

/**
 * Tokens the user keeps in their shell setup (`~/.zshenv` and the like). An app opened from the
 * Finder does not inherit that environment, so a login shell is asked, once it has answered. A
 * shell that did not answer (too slow right after a boot, broken) is asked again on the next load:
 * remembering its silence would leave Jira and Bitbucket "not connected" until a restart.
 */
interface ShellTokens {
  jira: string;
  bitbucket: string;
  email: string;
  /** The shell handed them over now; false: it did not, and these are what it gave last time, if anything. */
  answered: boolean;
}
let shellTokens: Promise<ShellTokens> | null = null;
/** What the shell handed over the last time it answered: kept when a later ask fails. */
let lastShellTokens: ShellTokens | null = null;
/** The login shell asked for the tokens; a test points it at a fake one. */
const SHELL_BIN = process.env.RP_SHELL_BIN || '/bin/zsh';
function readShellTokens(): Promise<ShellTokens> {
  shellTokens ??= (async () => {
    // Windows: an app inherits the user's environment variables, so no shell needs asking.
    if (process.platform === 'win32') {
      const email = (await run('git', ['config', '--global', 'user.email'])).trim();
      return { jira: process.env.JIRA_API_TOKEN || process.env.ATLASSIAN_API_TOKEN || '', bitbucket: process.env.BITBUCKET_API_TOKEN || '', email, answered: true };
    }
    // Interactive as well as login: tokens are often exported in ~/.zshrc, which a login shell
    // alone does not read. What the startup files print (themes, version managers) comes before
    // the marker and is dropped.
    const marker = '__WRANGLR_TOKENS__';
    const out = await run(SHELL_BIN, ['-ilc', `printf "${marker}%s\\0%s\\0%s" "\${JIRA_API_TOKEN:-$ATLASSIAN_API_TOKEN}" "$BITBUCKET_API_TOKEN" "$(git config --global user.email)"`], SHELL_TIMEOUT_MS);
    const at = out.lastIndexOf(marker);
    if (at < 0) {
      if (process.env.RP_DEBUG) console.log('[work] the login shell did not hand over the tokens; asking again on the next load');
      shellTokens = null;
      // A shell that answered before keeps its tokens: one slow ask must not disconnect anything.
      return { ...(lastShellTokens ?? { jira: '', bitbucket: '', email: '' }), answered: false };
    }
    const [jira = '', bitbucket = '', email = ''] = out.slice(at + marker.length).split('\0');
    lastShellTokens = { jira: jira.trim(), bitbucket: bitbucket.trim(), email: email.trim(), answered: true };
    return lastShellTokens;
  })();
  return shellTokens;
}

/** Where the tokens typed into Settings are kept. */
interface SecretStore {
  readonly lost: Set<string>;
  get(name: string): string;
  has(name: string): boolean;
  set(name: string, value: string | null): void;
  /** Reads a missing token again on its next use. */
  forgetMissing(): void;
  /** Reads again, on its next use, a token whose last read failed for another reason than "not there". */
  retryUnsure(): void;
}

/**
 * Windows: tokens encrypted with Electron's safeStorage (DPAPI, bound to the Windows user, not to
 * the app's signature, so a reinstall still reads them), in one file in the app's data folder.
 */
class SafeStorageSecrets implements SecretStore {
  readonly lost = new Set<string>();
  constructor(private readonly file: string) {}

  private read(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  }

  get(name: string): string {
    const stored = this.read()[name];
    if (!stored) return '';
    try {
      return safeStorage.decryptString(Buffer.from(stored, 'base64'));
    } catch {
      this.lost.add(name);
      return '';
    }
  }

  has(name: string): boolean {
    return !!this.get(name);
  }

  forgetMissing(): void {
    // read from the file on every use: nothing kept
  }

  retryUnsure(): void {
    // read from the file on every use: nothing kept
  }

  set(name: string, value: string | null): void {
    const all = this.read();
    if (value === null) delete all[name];
    else {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows cannot encrypt the token for this user.');
      all[name] = safeStorage.encryptString(value).toString('base64');
      this.lost.delete(name);
    }
    fs.writeFileSync(this.file, JSON.stringify(all, null, 2));
  }
}

/**
 * Tokens typed into Settings, as items of the user's login keychain ("Wranglr jira token", …),
 * written and read with the `security` tool. Not Electron's safeStorage: its key is bound to the
 * app's code signature, and the ad-hoc signature changes with every install, so a reinstalled app
 * could no longer read what the previous one stored. The token goes to `security` on its standard
 * input, never as an argument other processes could see.
 */
class KeychainSecrets implements SecretStore {
  private cache = new Map<string, string>();
  /** Names whose last read failed for another reason than "no such item" (a locked keychain, a timeout). */
  private unsure = new Set<string>();
  /** Names whose token was stored the old way and could not be read back. */
  readonly lost = new Set<string>();

  constructor(legacyFile: string) {
    this.migrate(legacyFile);
  }

  private service(name: string): string {
    return `Wranglr ${name} token`;
  }

  get(name: string): string {
    if (!this.cache.has(name)) {
      let value = '';
      try {
        value = execFileSync('/usr/bin/security', ['find-generic-password', '-a', 'wranglr', '-s', this.service(name), '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
      } catch (e) {
        // 44: no such item, a fact worth keeping. Anything else (a locked keychain, a timeout) is
        // asked again on the next load (retryUnsure), not on every read: each read blocks the main
        // process for up to 5 s, and not until a restart either.
        if ((e as { status?: number }).status !== 44) this.unsure.add(name);
      }
      this.cache.set(name, value);
    }
    return this.cache.get(name)!;
  }

  forgetMissing(): void {
    for (const [name, value] of this.cache) if (!value) this.cache.delete(name);
    this.unsure.clear();
  }

  retryUnsure(): void {
    for (const name of this.unsure) this.cache.delete(name);
    this.unsure.clear();
  }

  has(name: string): boolean {
    return !!this.get(name);
  }

  set(name: string, value: string | null): void {
    if (value === null) {
      try {
        execFileSync('/usr/bin/security', ['delete-generic-password', '-a', 'wranglr', '-s', this.service(name)], { stdio: 'ignore', timeout: 5000 });
      } catch {
        // was not there
      }
      this.cache.set(name, '');
      return;
    }
    if (/["\\\n]/.test(value)) throw new Error('The token contains characters a token never has.');
    // `security -i` reads its commands from standard input.
    execFileSync('/usr/bin/security', ['-i'], { input: `add-generic-password -U -a wranglr -s "${this.service(name)}" -w "${value}"\n`, stdio: ['pipe', 'ignore', 'pipe'], timeout: 5000 });
    // `security -i` reports success even when a command inside failed: read it back.
    this.cache.delete(name);
    if (this.get(name) !== value) throw new Error('The keychain did not keep the token.');
    this.lost.delete(name);
  }

  /**
   * The file earlier versions wrote is not decrypted: its key belongs to an older signature, and
   * asking for it makes macOS prompt for the keychain password. Its tokens are reported as lost,
   * to be pasted once more, and the file is removed.
   */
  private migrate(file: string): void {
    if (!fs.existsSync(file)) return;
    try {
      for (const name of Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>)) {
        if (!this.has(name)) this.lost.add(name);
      }
    } catch {
      // unreadable: nothing to report
    }
    fs.rmSync(file, { force: true });
  }
}

/** A network failure, not an answer: no route, no name, refused, timed out. */
function isNetworkError(e: unknown): boolean {
  const err = e as Error & { cause?: { code?: string } };
  return err?.name === 'TimeoutError' || err?.name === 'AbortError' || err?.message === 'fetch failed' || !!err?.cause?.code;
}

/** fetch, tried once more after a short pause when the network failed (a wake from sleep, a VPN coming up). */
async function fetchRetry(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    await new Promise((r) => setTimeout(r, 3000));
    return fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  }
}

async function getJson(url: string, init: RequestInit): Promise<{ body: unknown; headers: Headers }> {
  const res = await fetchRetry(url, init);
  if (res.status === 401 || res.status === 403) throw new Error(`${res.status}: the token was refused`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return { body: await res.json(), headers: res.headers };
}

/** Starts the text of an error that means "the server could not be reached", not "it said no". */
export const OFFLINE = 'not reachable';

function reason(e: unknown, host: string): string {
  if (isNetworkError(e)) return `${OFFLINE}: ${host} does not answer. Connect the VPN; it loads again on its own when the VPN is back.`;
  const err = e as Error;
  return err?.message || String(e);
}

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/;

interface JiraIssue {
  key: string;
  fields: { summary?: string; status?: { name?: string; statusCategory?: { key?: string } }; issuetype?: { name?: string }; priority?: { name?: string }; updated?: string };
}

interface BbPr {
  id: number;
  title: string;
  updatedDate: number;
  fromRef: { displayId: string; latestCommit: string };
  toRef: { repository: { slug: string; project: { key: string } } };
  author: { user: { name: string; displayName: string } };
  reviewers: { user: { name: string }; approved: boolean; status: string }[];
  properties?: { openTaskCount?: number; mergeResult?: { outcome?: string } };
  links: { self: { href: string }[] };
}

/** Markdown to Jira wiki markup, for a comment: headings, lists, code, bold, italics, links. */
export function markdownToJira(md: string): string {
  const out: string[] = [];
  let inCode = false;
  for (const line of md.replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(line)) {
      out.push(inCode ? '{code}' : '{code}');
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(line);
      continue;
    }
    let l = line;
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) l = `h${h[1].length}. ${h[2]}`;
    const ul = /^(\s*)[-*+]\s+(.*)$/.exec(l);
    if (ul) l = `${'*'.repeat(Math.floor(ul[1].length / 2) + 1)} ${ul[2]}`;
    const ol = /^(\s*)\d+[.)]\s+(.*)$/.exec(l);
    if (ol) l = `${'#'.repeat(Math.floor(ol[1].length / 2) + 1)} ${ol[2]}`;
    // Inline: code first (its content stays as it is), then bold, italics and links.
    const codes: string[] = [];
    l = l.replace(/`([^`]+)`/g, (_m, c: string) => `\u0000${codes.push(c) - 1}\u0000`);
    l = l
      .replace(/\*\*([^*]+)\*\*/g, '\u0001$1\u0001')
      .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?=[^*\w]|$)/g, '$1_$2_')
      .replace(/\u0001/g, '*')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '[$1|$2]');
    l = l.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => `{{${codes[Number(i)]}}}`);
    out.push(l);
  }
  return out.join('\n');
}

/** What changed on the user's pull requests between two loads, as notifications. */
function prChanges(before: { prs: WorkPr[] | null; reviews: WorkPr[] | null }, after: { mine: WorkPr[]; review: WorkPr[] }): { title: string; body: string; url: string }[] {
  if (!before.prs || !before.reviews) return []; // the first load says nothing
  const out: { title: string; body: string; url: string }[] = [];
  const key = (p: WorkPr) => `${p.repo}#${p.id}`;
  const old = new Map(before.prs.map((p) => [key(p), p]));
  for (const p of after.mine) {
    const o = old.get(key(p));
    if (!o) continue;
    const name = `#${p.id} ${p.repo.split('/')[1]}`;
    if (p.build === 'failed' && o.build !== 'failed') out.push({ title: `Build failed · ${name}`, body: p.title, url: p.url });
    if (p.build === 'ok' && o.build === 'failed') out.push({ title: `Build green again · ${name}`, body: p.title, url: p.url });
    if (p.approvals > o.approvals) out.push({ title: `Approved · ${name}`, body: `${p.approvals} of ${p.reviewers} approvals · ${p.title}`, url: p.url });
    if (p.needsWork && !o.needsWork) out.push({ title: `Changes requested · ${name}`, body: p.title, url: p.url });
    if (p.openTasks > o.openTasks) out.push({ title: `New task · ${name}`, body: `${p.openTasks} open ${p.openTasks === 1 ? 'task' : 'tasks'} · ${p.title}`, url: p.url });
    if (p.conflicted && !o.conflicted) out.push({ title: `Merge conflict · ${name}`, body: p.title, url: p.url });
  }
  const seen = new Set(before.reviews.map(key));
  for (const p of after.review) {
    if (!seen.has(key(p)) && p.myStatus === 'unapproved') out.push({ title: `Review asked · #${p.id} ${p.repo.split('/')[1]}`, body: `${p.author}: ${p.title}`, url: p.url });
  }
  return out;
}

export class Work {
  /** Called for every change on a pull request worth a notification. */
  onPrChange: (change: { title: string; body: string; url: string }) => void = () => {};
  private state: WorkState = emptyState();
  private secrets!: SecretStore;
  private timer: NodeJS.Timeout | null = null;
  /** A load again soon after the login shell did not hand over the tokens. */
  private shellRetry: NodeJS.Timeout | null = null;
  /** Such loads in a row; after SHELL_RETRIES the regular round takes over. */
  private shellRetries = 0;
  private running: Promise<void> | null = null;
  private fixture: string | undefined = process.env.RP_WORK_FIXTURE;

  constructor(
    private readonly legacySecretsFile: string,
    private readonly settings: () => Settings,
    private readonly onChange: () => void,
  ) {}

  /** Opens the token store (the keychain on macOS) and clears out what earlier versions left. */
  init(): void {
    this.secrets = process.platform === 'win32' ? new SafeStorageSecrets(this.legacySecretsFile.replace(/secrets\.json$/, 'tokens.json')) : new KeychainSecrets(this.legacySecretsFile);
  }

  get(): WorkState {
    return this.state;
  }

  async tokens(): Promise<{ jira: TokenSource; bitbucket: TokenSource }> {
    if (this.fixture) {
      // A connector the fixture leaves out has no token, as on a fresh install.
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(fs.readFileSync(this.fixture, 'utf8')) as Record<string, unknown>;
      } catch {
        // no fixture yet
      }
      return { jira: 'tickets' in data ? 'stored' : '', bitbucket: 'prs' in data ? 'stored' : '' };
    }
    const shell = await readShellTokens();
    return {
      jira: this.secrets.has('jira') ? 'stored' : shell.jira ? 'env' : '',
      bitbucket: this.secrets.has('bitbucket') ? 'stored' : shell.bitbucket ? 'env' : '',
    };
  }

  saveSecrets(secrets: Secrets): void {
    if (secrets.jiraToken !== undefined && secrets.jiraToken !== '') this.secrets.set('jira', secrets.jiraToken === null ? null : secrets.jiraToken.trim());
    if (secrets.bitbucketToken !== undefined && secrets.bitbucketToken !== '') this.secrets.set('bitbucket', secrets.bitbucketToken === null ? null : secrets.bitbucketToken.trim());
  }

  /** Refreshes now and then every `everyMs`. */
  start(everyMs: number): void {
    if (this.timer) clearInterval(this.timer);
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), everyMs);
  }

  /** Refreshes when the last refresh is older than `minAgeMs`, or when a server did not answer on it. */
  refreshIfStaleOrOffline(minAgeMs: number): void {
    if (this.offline() || !this.state.updatedAt || Date.now() - new Date(this.state.updatedAt).getTime() > minAgeMs) void this.refresh();
  }

  /** A connector that is set up could not reach its server on the last load. */
  offline(): boolean {
    return [this.state.jira, this.state.bitbucket, this.state.github].some((c) => c.configured && c.error.startsWith(OFFLINE));
  }

  /**
   * The user's "Load again": asks the login shell and the keychain once more for a token that was
   * missing (what the shell handed over before stays if it fails), then loads. After a load that is
   * already running, so the new answers are the ones it uses.
   */
  async rereadTokensAndRefresh(): Promise<void> {
    if (this.running) await this.running;
    if (!this.fixture) {
      shellTokens = null;
      this.secrets.forgetMissing();
    }
    return this.refresh();
  }

  refresh(): Promise<void> {
    this.running ??= this.load().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private set(change: Partial<WorkState>): void {
    this.state = { ...this.state, ...change };
    this.onChange();
  }

  private async load(): Promise<void> {
    if (this.fixture) {
      try {
        const data = JSON.parse(fs.readFileSync(this.fixture, 'utf8')) as Partial<WorkState>;
        // A list missing from the fixture stands for a connector that is not set up.
        const jiraOn = 'tickets' in data;
        const bbOn = 'prs' in data;
        // GitHub runs for real in a test too (against the fake gh of RP_GH_BIN) when switched on.
        const gh = this.settings().github ? await loadGithubPrs().then((p) => ({ p, e: '' }), (e) => ({ p: null, e: reason(e, 'github.com') })) : null;
        if (gh?.p) {
          data.prs = [...(data.prs ?? []), ...gh.p.mine];
          data.reviews = [...(data.reviews ?? []), ...gh.p.review];
        }
        // The fixture can change between loads, so the notifications can be tested on it.
        if (data.prs && data.reviews) for (const change of prChanges({ prs: this.state.prs, reviews: this.state.reviews }, { mine: data.prs, review: data.reviews })) this.onPrChange(change);
        this.set({
          ...emptyState(),
          ...data,
          jira: { configured: jiraOn, error: '' },
          bitbucket: { configured: bbOn, error: '' },
          github: { configured: !!gh, error: gh?.e ?? '' },
          updatedAt: new Date().toISOString(),
        });
      } catch (e) {
        this.set({ jira: { configured: true, error: reason(e, 'the fixture') } });
      }
      return;
    }
    this.set({ loading: true });
    const settings = this.settings();
    this.secrets.retryUnsure();
    // The shell is asked only for what Settings and the keychain do not hold: a shell that never
    // answers must not hold up every load by its time limit.
    const needShell = !(this.secrets.get('jira') && settings.jiraEmail.trim() && this.secrets.get('bitbucket'));
    const shell = needShell ? await readShellTokens() : { ...(lastShellTokens ?? { jira: '', bitbucket: '', email: '' }), answered: true };
    // The shell did not answer: its tokens may be all that connects Jira or Bitbucket, and the
    // menus (with Load again) stay hidden until they are connected. Try again in half a minute.
    if (shell.answered) this.shellRetries = 0;
    else if (!this.shellRetry && this.shellRetries < SHELL_RETRIES) {
      this.shellRetries++;
      this.shellRetry = setTimeout(() => {
        this.shellRetry = null;
        void this.refresh();
      }, SHELL_RETRY_MS);
    }
    const jiraToken = this.secrets.get('jira') || shell.jira;
    const email = settings.jiraEmail.trim() || shell.email;
    const bbToken = this.secrets.get('bitbucket') || shell.bitbucket;
    const jiraOn = !!(settings.jiraSite.trim() && jiraToken && email);
    const bbOn = !!(settings.bitbucketUrl.trim() && bbToken);
    const ghOn = settings.github;

    const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const [tickets, prs, gh] = await Promise.all([
      jiraOn ? this.loadTickets(settings.jiraSite, email, jiraToken).then((t) => ({ t, e: '' }), (e) => ({ t: null, e: reason(e, host(settings.jiraSite)) })) : Promise.resolve({ t: null, e: '' }),
      bbOn ? this.loadPrs(settings.bitbucketUrl, bbToken).then((p) => ({ p, e: '' }), (e) => ({ p: null, e: reason(e, host(settings.bitbucketUrl)) })) : Promise.resolve({ p: null, e: '' }),
      ghOn ? loadGithubPrs().then((p) => ({ p, e: '' }), (e) => ({ p: null, e: reason(e, 'github.com') })) : Promise.resolve({ p: null, e: '' }),
    ]);
    // Bitbucket and GitHub share one list; a side that failed keeps what its last good load found.
    const prsOn = bbOn || ghOn;
    const keep = (from: WorkPr[] | null, isGh: boolean) => (from ?? []).filter((p) => p.url.includes('github.com') === isGh);
    const merged = {
      mine: [...(bbOn ? prs.p?.mine ?? keep(this.state.prs, false) : []), ...(ghOn ? gh.p?.mine ?? keep(this.state.prs, true) : [])],
      review: [...(bbOn ? prs.p?.review ?? keep(this.state.reviews, false) : []), ...(ghOn ? gh.p?.review ?? keep(this.state.reviews, true) : [])],
    };
    if (prs.p || gh.p) for (const change of prChanges({ prs: this.state.prs, reviews: this.state.reviews }, merged)) this.onPrChange(change);
    const lost = (name: string) => (this.secrets.lost.has(name) ? 'the stored token could not be read after an update; paste it again in Settings' : '');
    this.set({
      // A failed refresh keeps what the last good one found.
      tickets: jiraOn ? tickets.t ?? this.state.tickets : null,
      prs: prsOn ? merged.mine : null,
      reviews: prsOn ? merged.review : null,
      // A token lost in the move to the keychain shows as an error, not as "not connected".
      jira: { configured: jiraOn || !!lost('jira'), error: tickets.e || (jiraOn ? '' : lost('jira')) },
      bitbucket: { configured: bbOn || !!lost('bitbucket'), error: prs.e || (bbOn ? '' : lost('bitbucket')) },
      github: { configured: ghOn, error: gh.e },
      updatedAt: new Date().toISOString(),
      loading: false,
    });
  }

  /**
   * Where the token is accepted. A classic API token works on the site itself; a token with scopes
   * only through api.atlassian.com/ex/jira/<cloud id>. Checked on /myself first, because a search
   * with a refused token does not fail: Jira answers it as for an anonymous visitor, with nothing.
   */
  /**
   * Posts a comment to a ticket, as the token's user. The site first; a token with scopes only
   * works through api.atlassian.com and needs write:jira-work there.
   */
  async postComment(ticket: string, markdown: string): Promise<string> {
    if (!/^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/.test(ticket)) return 'Not a ticket key.';
    // A test run never posts: it says what it would have posted.
    if (this.fixture) {
      console.log(`[jira-comment] ${ticket} ${markdownToJira(markdown).split('\n')[0]}`);
      return '';
    }
    const settings = this.settings();
    const shell = await readShellTokens();
    const token = this.secrets.get('jira') || shell.jira;
    const email = settings.jiraEmail.trim() || shell.email;
    const base = settings.jiraSite.trim().replace(/\/+$/, '');
    if (!token || !email || !base) return 'Jira is not connected: set it up in Settings.';
    const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
    const post = (api: string) =>
      fetchRetry(`${api}/rest/api/2/issue/${ticket}/comment`, {
        method: 'POST',
        headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: markdownToJira(markdown) }),
      });
    try {
      let res = await post(base);
      if (res.status === 401 || res.status === 403) {
        const { body } = await getJson(`${base}/_edge/tenant_info`, {});
        const cloudId = (body as { cloudId?: string }).cloudId;
        if (cloudId) res = await post(`https://api.atlassian.com/ex/jira/${cloudId}`);
      }
      if (res.ok) return '';
      if (res.status === 401 || res.status === 403) return 'Jira refused: the token may only read (a token with scopes needs write:jira-work).';
      if (res.status === 404) return `${ticket} was not found, or the token's user cannot see it.`;
      return `Jira answered ${res.status} ${res.statusText}.`;
    } catch (e) {
      return reason(e, base.replace(/^https?:\/\//, ''));
    }
  }

  private async search(api: string, auth: string): Promise<Response> {
    return fetchRetry(`${api}/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql: TICKET_JQL, fields: ['summary', 'status', 'issuetype', 'priority', 'updated'], maxResults: 50 }),
    });
  }

  private async loadTickets(site: string, email: string, token: string): Promise<WorkTicket[]> {
    const base = site.trim().replace(/\/+$/, '');
    const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
    let res: Response | null = null;
    // A classic token: accepted by the site itself. Checked on /myself, because a search with a
    // refused token does not fail there: it is answered as for an anonymous visitor, with nothing.
    const me = await fetchRetry(`${base}/rest/api/3/myself`, { headers: { Authorization: auth, Accept: 'application/json' } });
    if (me.ok) res = await this.search(base, auth);
    else {
      // A token with scopes works only through api.atlassian.com, which answers nobody without one,
      // so a 200 there is proof enough. It needs the scope read:jira-work.
      const { body } = await getJson(`${base}/_edge/tenant_info`, {});
      const cloudId = (body as { cloudId?: string }).cloudId;
      if (cloudId) res = await this.search(`https://api.atlassian.com/ex/jira/${cloudId}`, auth);
      if (!res?.ok) {
        throw new Error(`refused for ${email} (site ${me.status}, api.atlassian.com ${res?.status ?? '-'}). Check the email in Settings; a token with scopes needs read:jira-work`);
      }
    }
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const body = await res.json();
    const issues = ((body as { issues?: JiraIssue[] }).issues ?? []) as JiraIssue[];
    const tickets = issues.map((i) => ({
      key: i.key,
      summary: i.fields.summary ?? '',
      status: i.fields.status?.name ?? '',
      category: i.fields.status?.statusCategory?.key ?? '',
      type: i.fields.issuetype?.name ?? '',
      priority: i.fields.priority?.name ?? '',
      url: `${base}/browse/${i.key}`,
      updated: i.fields.updated ?? '',
    }));
    // Array.prototype.sort is stable, so Jira's newest-first order holds within a status.
    return tickets.sort((a, b) => statusRank(a.status, a.category) - statusRank(b.status, b.category)).map(({ category: _category, ...t }) => t);
  }

  private async loadPrs(url: string, token: string): Promise<{ mine: WorkPr[]; review: WorkPr[] }> {
    const base = url.trim().replace(/\/+$/, '');
    const init: RequestInit = { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } };
    const page = (role: string) => getJson(`${base}/rest/api/1.0/dashboard/pull-requests?state=OPEN&role=${role}&limit=50`, init);
    const [authored, reviewing] = await Promise.all([page('AUTHOR'), page('REVIEWER')]);
    // Bitbucket names the user a token belongs to in a response header.
    const me = authored.headers.get('x-ausername') ?? '';
    const builds = new Map<string, BuildState>();
    const buildOf = async (commit: string): Promise<BuildState> => {
      if (!builds.has(commit)) {
        try {
          const { body } = await getJson(`${base}/rest/build-status/1.0/commits/${commit}`, init);
          const states = ((body as { values?: { state: string }[] }).values ?? []).map((v) => v.state);
          builds.set(commit, !states.length ? 'none' : states.includes('FAILED') ? 'failed' : states.includes('INPROGRESS') ? 'running' : 'ok');
        } catch {
          builds.set(commit, 'none');
        }
      }
      return builds.get(commit)!;
    };
    const map = async (pr: BbPr): Promise<WorkPr> => {
      const mine = pr.reviewers.find((r) => r.user.name === me);
      return {
        id: pr.id,
        repo: `${pr.toRef.repository.project.key}/${pr.toRef.repository.slug}`,
        title: pr.title,
        url: pr.links.self[0]?.href ?? '',
        branch: pr.fromRef.displayId,
        ticket: KEY_RE.exec(pr.fromRef.displayId)?.[1] ?? KEY_RE.exec(pr.title)?.[1] ?? '',
        author: pr.author.user.displayName,
        approvals: pr.reviewers.filter((r) => r.approved).length,
        reviewers: pr.reviewers.length,
        needsWork: pr.reviewers.some((r) => r.status === 'NEEDS_WORK'),
        openTasks: pr.properties?.openTaskCount ?? 0,
        conflicted: pr.properties?.mergeResult?.outcome === 'CONFLICTED',
        build: await buildOf(pr.fromRef.latestCommit),
        myStatus: !mine ? '' : mine.status === 'APPROVED' ? 'approved' : mine.status === 'NEEDS_WORK' ? 'needs-work' : 'unapproved',
        updated: new Date(pr.updatedDate).toISOString(),
      };
    };
    const values = (r: { body: unknown }) => ((r.body as { values?: BbPr[] }).values ?? []) as BbPr[];
    return {
      mine: await Promise.all(values(authored).map(map)),
      review: await Promise.all(values(reviewing).map(map)),
    };
  }
}
