// End-to-end check of Wranglr: drives the real app through its UI with throwaway data.
// It starts real Claude Code sessions with one-word prompts, so it needs `claude` and costs a few tokens.
//
//   npm run e2e
//
// The window is never shown (RP_HIDDEN), so it does not get in the way and cannot be clicked by accident.
// Fixture: ~/Development/.wranglr-e2e (a git repo, its worktrees, a general folder, the app's state),
// removed at the end unless KEEP=1. Screenshots and the app log go to e2e/out/.
import { _electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FIX = path.join(os.homedir(), 'Development', '.wranglr-e2e');
const REPO = path.join(FIX, 'repo');
const GENERAL = path.join(FIX, 'general');
const UD = path.join(FIX, 'userdata');
// What Jira and Bitbucket would answer; the app reads it instead of calling them (RP_WORK_FIXTURE).
const WORK = path.join(FIX, 'work.json');
const OUT = path.join(ROOT, 'e2e', 'out');
// A host that resolves only on your VPN; without one the VPN trigger check is skipped.
const VPN_HOST = process.env.E2E_VPN_HOST || '';
const SKILLS = path.join(FIX, 'skills');
const SKILL = 'e2e-review';

const results = [];
let log = '';
let errors = '';
let app;
let page;

async function check(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    const skipped = typeof detail === 'string' && detail.startsWith('SKIP');
    results.push({ ok: true, skipped, name });
    console.log(`  ${skipped ? 'SKIP' : 'PASS'} ${name}${typeof detail === 'string' ? ` - ${detail.replace(/^SKIP:? ?/, '')}` : ''} (${Math.round((Date.now() - started) / 1000)}s)`);
  } catch (e) {
    results.push({ ok: false, name });
    console.log(`  FAIL ${name} - ${String(e?.message ?? e).split('\n')[0]}`);
    await shot(`fail-${name.replace(/\W+/g, '-').slice(0, 50)}`);
  }
}
async function shot(name) {
  try {
    await page.screenshot({ path: path.join(OUT, `${name}.png`), timeout: 8000 });
  } catch {
    // window gone or not paintable while hidden
  }
}
// Before anything was added there is no state file yet.
const state = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(UD, 'state.json'), 'utf8'));
  } catch {
    return { projects: [], sessions: [], settings: { routines: [], favoriteSkills: [] }, selectedSessionId: null };
  }
};
const saveState = (s) => fs.writeFileSync(path.join(UD, 'state.json'), JSON.stringify(s, null, 2));
function output(sessionId) {
  try {
    return fs.readFileSync(path.join(UD, `debug-${sessionId}.log`), 'utf8');
  } catch {
    return '';
  }
}
async function waitFor(what, test, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timed out waiting for ${what}`);
}
const hooks = (id, event) => (log.match(new RegExp(`\\[hook\\] ${id} ${event}\\b`, 'g')) || []).length;
const sessionByTitle = (title) => state().sessions.find((s) => s.title === title);
const selectedId = () => state().selectedSessionId;
async function typeInTerminal(text) {
  await page.locator('.term-host:visible .xterm-helper-textarea').focus();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
function hhmm(minutesFromNow) {
  const d = new Date(Date.now() + minutesFromNow * 60000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function launch() {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [ROOT],
    cwd: ROOT,
    env: {
      ...process.env,
      RP_USER_DATA: UD,
      RP_DEBUG: '1',
      RP_HIDDEN: '1',
      RP_E2E_PICK_FOLDER: REPO,
      RP_GENERAL_FOLDER: GENERAL,
      RP_WORK_FIXTURE: WORK,
      RP_EXTRA_SKILLS: SKILLS,
      RP_GH_BIN: path.join(FIX, 'fake-gh.sh'),
      // Research steps run this instead of claude: no tokens, fixed answers, arguments logged.
      RP_CLAUDE_BIN: path.join(FIX, 'fake-claude.sh'),
      RP_FAKE_CLAUDE_LOG: path.join(FIX, 'fake-claude.log'),
    },
  });
  app.process().stdout.on('data', (d) => {
    log += d.toString();
  });
  app.process().stderr.on('data', (d) => {
    errors += d.toString();
  });
  app.process().on('exit', (code, signal) => {
    errors += `\n[app exited] code=${code} signal=${signal}\n`;
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.locator('.rail').waitFor({ timeout: 15000 });
}

function setupFixture() {
  fs.rmSync(FIX, { recursive: true, force: true });
  fs.mkdirSync(REPO, { recursive: true });
  fs.mkdirSync(GENERAL, { recursive: true });
  fs.mkdirSync(path.join(SKILLS, SKILL), { recursive: true });
  fs.writeFileSync(path.join(SKILLS, SKILL, 'SKILL.md'), `---\nname: ${SKILL}\ndescription: A skill the end-to-end test brings along.\n---\n\nDo nothing.\n`);
  fs.mkdirSync(OUT, { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', REPO, '-c', 'user.name=e2e', '-c', 'user.email=e2e@localhost', ...a], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(REPO, 'README.md'), '# e2e fixture\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  // The fake claude runs on this test's own node: the PATH the app gives its children may find
  // another one first (a Homebrew node can be broken).
  fs.writeFileSync(path.join(FIX, 'fake-claude.sh'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(ROOT, 'e2e', 'fake-claude.mjs')}" "$@"\n`, { mode: 0o755 });
  // A fake GitHub CLI (RP_GH_BIN): answers the calls the GitHub connector makes.
  fs.writeFileSync(
    path.join(FIX, 'fake-gh.mjs'),
    `const a = process.argv.slice(2).join(' ');
const hit = (n, t, author) => ({ number: n, title: t, url: 'https://github.com/octo/app/pull/' + n, updatedAt: new Date().toISOString(), repository: { nameWithOwner: 'octo/app' }, author: { login: author } });
if (a.startsWith('api user')) console.log('me');
else if (a.includes('--author=@me')) console.log(JSON.stringify([hit(21, 'Add search to the docs', 'me')]));
else if (a.includes('--review-requested=@me')) console.log(JSON.stringify([hit(22, 'Faster start-up', 'kim')]));
else if (a.startsWith('pr view') && a.includes('/21')) console.log(JSON.stringify({ headRefName: 'feature/DOC-5-search', reviewDecision: 'CHANGES_REQUESTED', mergeable: 'MERGEABLE', author: { login: 'me' }, latestReviews: [{ author: { login: 'kim' }, state: 'CHANGES_REQUESTED' }, { author: { login: 'lee' }, state: 'APPROVED' }], reviewRequests: [], statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }] }));
else if (a.startsWith('pr view')) console.log(JSON.stringify({ headRefName: 'perf/startup', reviewDecision: '', mergeable: 'CONFLICTING', author: { login: 'kim', name: 'Kim' }, latestReviews: [], reviewRequests: [{ login: 'me' }], statusCheckRollup: [{ status: 'IN_PROGRESS' }] }));
else { console.error('unexpected: ' + a); process.exit(1); }
`,
  );
  fs.writeFileSync(path.join(FIX, 'fake-gh.sh'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(FIX, 'fake-gh.mjs')}" "$@"\n`, { mode: 0o755 });
  const pr = { repo: 'E2E/repo', author: 'Someone', reviewers: 3, needsWork: false, openTasks: 0, conflicted: false, updated: new Date().toISOString() };
  fs.writeFileSync(
    WORK,
    JSON.stringify({
      tickets: [
        { key: 'CORE-1', summary: 'The worktree ticket', status: 'In Progress', type: 'Bug', priority: 'Medium', url: 'https://jira.invalid/browse/CORE-1', updated: '' },
        { key: 'CORE-2', summary: 'A ticket without a session', status: 'Ready', type: 'Story', priority: 'Medium', url: 'https://jira.invalid/browse/CORE-2', updated: '' },
      ],
      prs: [{ ...pr, id: 7, title: 'Fix CORE-1', url: 'https://git.invalid/7', branch: 'feature/CORE-1', ticket: 'CORE-1', approvals: 2, build: 'ok', myStatus: '' }],
      reviews: [{ ...pr, id: 8, title: 'Someone else', url: 'https://git.invalid/8', branch: 'feature/CORE-9', ticket: 'CORE-9', approvals: 0, build: 'failed', myStatus: 'unapproved' }],
    }),
  );
}

function cleanup() {
  if (process.env.KEEP) return;
  fs.rmSync(FIX, { recursive: true, force: true });
  // transcripts of the test sessions, under ~/.claude/projects/<folder with dashes>
  const projects = path.join(os.homedir(), '.claude', 'projects');
  for (const d of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (d.includes('-wranglr-e2e')) fs.rmSync(path.join(projects, d), { recursive: true, force: true });
  }
}

async function main() {
  setupFixture();
  await launch();
  console.log('Wranglr e2e');

  await check('first start is empty and asks for a project', async () => {
    await page.getByText('Add your first project').waitFor({ timeout: 10000 });
    await page.getByRole('heading', { name: 'Welcome to Wranglr' }).waitFor();
    // The logo is an image file: it must load from the built app, in the toolbar and on the welcome page.
    const logos = await page.locator('img.logo').evaluateAll((imgs) => imgs.map((i) => i.naturalWidth));
    if (logos.length !== 2 || logos.some((w) => !w)) throw new Error(`logo images: ${JSON.stringify(logos)}`);
    await shot('0-welcome');
    const s = state();
    if (s.sessions.length || s.projects.length) throw new Error('expected no project and no session');
  });

  let general = '';
  await check('add project: one step, opens with a terminal in the repository', async () => {
    await page.locator('.welcome').getByRole('button', { name: 'Add project' }).click();
    await page.locator('.project-name', { hasText: 'repo' }).waitFor();
    await waitFor('the project session', () => state().sessions.some((x) => x.cwd === REPO), 5000);
    const s = state();
    const sess = s.sessions.find((x) => x.cwd === REPO);
    if (s.selectedSessionId !== sess.id || sess.claudeActive || !sess.projectId) throw new Error('project terminal not selected, not plain, or without a project');
    general = sess.id;
    await page.locator('.session-head', { hasText: 'terminal' }).waitFor({ timeout: 10000 });
    return 'status: terminal';
  });

  await check('the terminal is a real shell', async () => {
    await waitFor('a prompt', () => output(general).length > 0, 20000);
    await typeInTerminal('echo wranglr-$((40+2))');
    await waitFor('the command output', () => output(general).includes('wranglr-42'), 10000);
  });

  await check('claude typed by hand is tracked (hooks, conversation id)', async () => {
    await typeInTerminal("claude 'Reply with exactly one word: alpha'");
    await waitFor('the turn to end', () => hooks(general, 'stop') >= 1, 150000);
    if (!hooks(general, 'start') || !hooks(general, 'prompt')) throw new Error('missing start or prompt hook');
    const s = state().sessions.find((x) => x.id === general);
    if (!s.claudeActive || !s.hasConversation || !/^[0-9a-f-]{36}$/.test(s.claudeSessionId)) throw new Error(`state: ${JSON.stringify({ a: s.claudeActive, c: s.hasConversation, id: s.claudeSessionId })}`);
    return 'start -> prompt -> stop';
  });

  await check('Claude names the session', async () => {
    await waitFor('a title from Claude', () => !!state().sessions.find((x) => x.id === general).autoTitle, 30000);
    // Claude may rename the conversation once more right after its first title: wait until the
    // stored title and the row agree.
    let title = '';
    await waitFor('the row to show Claude\'s title', async () => {
      title = state().sessions.find((x) => x.id === general).autoTitle;
      return (await page.locator('.session-row .session-title', { hasText: title }).count()) > 0;
    }, 15000);
    return `"${title}"`;
  });

  let projectTerminal = '';
  await check('the + beside a project opens a terminal in that project at once', async () => {
    const before = state().sessions.length;
    await page.getByRole('button', { name: 'New terminal in repo' }).click();
    await waitFor('the new terminal', () => state().sessions.length === before + 1, 5000);
    if (await page.getByRole('dialog').count()) throw new Error('a dialog opened');
    const s = state().sessions.find((x) => x.id === selectedId());
    if (s.cwd !== REPO || s.claudeActive) throw new Error(`created in ${s.cwd}`);
    projectTerminal = s.id;
    // The New session row opens the dialog with this project chosen; a terminal from there.
    await page.locator('.project', { hasText: 'repo' }).locator('.session-new').click();
    const dialog = page.getByRole('dialog', { name: /New session in repo/ });
    await dialog.waitFor({ timeout: 3000 });
    await dialog.getByRole('button', { name: 'Terminal' }).click();
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await waitFor('a second one from the New session row', () => state().sessions.length === before + 2 && state().sessions.find((x) => x.id === selectedId()).cwd === REPO, 5000);
    await page.locator('.project-row.current', { hasText: 'repo' }).waitFor({ timeout: 3000 });
    return '+ without a dialog, New session through it with the project chosen';
  });

  let worktreeSession = '';
  await check('new session (⌘N): Claude in its own worktree, branch follows the ticket', async () => {
    await page.keyboard.press('Meta+N');
    const dialog = page.getByRole('dialog', { name: 'New session' });
    if ((await dialog.locator('#sproj').inputValue()) === '') throw new Error('project of the session on screen was not preselected');
    await dialog.locator('#sprompt').fill('Reply with exactly one word: beta');
    await dialog.locator('label.check', { hasText: 'Own worktree' }).locator('input').check();
    await dialog.locator('#sticket').fill('core-1');
    const branch = await dialog.locator('#sbranch').inputValue();
    if (branch !== 'feature/CORE-1') throw new Error(`branch suggestion was "${branch}"`);
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 20000 });
    const wt = path.join(FIX, 'repo-worktrees', 'wt-CORE-1');
    if (!fs.existsSync(wt)) throw new Error('worktree folder missing');
    const list = execFileSync('git', ['-C', REPO, 'worktree', 'list'], { encoding: 'utf8' });
    if (!list.includes('wt-CORE-1') || !list.includes('feature/CORE-1')) throw new Error('git does not list the worktree');
    worktreeSession = selectedId();
    await page.locator('.session-row .ticket', { hasText: 'CORE-1' }).waitFor();
    await waitFor('the first turn', () => hooks(worktreeSession, 'stop') >= 1, 150000);
    if (!/beta/i.test(output(worktreeSession).split('beta').slice(1).join(''))) throw new Error('no answer after the prompt');
    await shot('1-session');
    return 'wt-CORE-1 on feature/CORE-1, prompt -> stop';
  });

  await check('session header: branch, worktree, Jira status and the PR of the branch', async () => {
    const head = page.locator('.session-head');
    await head.locator('.chip.branch', { hasText: 'feature/CORE-1' }).waitFor({ timeout: 15000 });
    await head.locator('.chip.branch .wt-tag', { hasText: 'worktree' }).waitFor();
    await head.locator('.status-pill', { hasText: 'In Progress' }).waitFor();
    await head.locator('.chip.pr', { hasText: '#7' }).waitFor();
    await page.locator('.session-row.on .session-sub', { hasText: 'wt feature/CORE-1' }).waitFor();
    return 'feature/CORE-1 · worktree · In Progress · #7 2/3';
  });

  await check('Tickets menu: a ticket with a session opens it, one without starts a filled-in session', async () => {
    await page.locator('.toolbar').getByRole('button', { name: /Tickets/ }).click();
    const menu = page.locator('.dropdown');
    await menu.locator('.work-row', { hasText: 'CORE-1' }).locator('.row-action', { hasText: 'Open' }).waitFor();
    await menu.locator('.work-row', { hasText: 'CORE-2' }).locator('.work-main').click();
    const dialog = page.getByRole('dialog', { name: /New session/ });
    if ((await dialog.locator('#sticket').inputValue()) !== 'CORE-2') throw new Error('ticket not filled in');
    if ((await dialog.locator('#stitle').inputValue()) !== 'A ticket without a session') throw new Error('title not filled in');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.locator('.toolbar').getByRole('button', { name: /PRs/ }).click();
    await page.locator('.dropdown .work-row', { hasText: '#8' }).locator('.status-pill', { hasText: 'to review' }).waitFor();
    await page.keyboard.press('Escape');
    if (!(await page.locator('.toolbar .count.blue', { hasText: '1' }).count())) throw new Error('no review count on PRs');
    return 'Open for CORE-1, Start for CORE-2, 1 PR to review';
  });

  await check('Claude working in a worktree from the main checkout: the session follows it, and back', async () => {
    // What Claude Code's PostToolUse hook sends, posted from the plain terminal in the repository.
    const wt = path.join(FIX, 'repo-worktrees', 'wt-CORE-1');
    await page.locator('.session-row', { hasText: /terminal/ }).filter({ hasNot: page.locator('.ticket') }).first().click();
    const id = selectedId();
    const post = (input, tool = 'Bash') => typeInTerminal(`curl -s -X POST --data-binary '${JSON.stringify({ cwd: REPO, tool_name: tool, tool_input: input })}' "$RP_HOOK_URL/tool"`);
    await post({ command: `cd ${wt} && git status` });
    await waitFor('the worktree to be recorded', () => state().sessions.find((x) => x.id === id).workPath === wt, 8000);
    await page.locator('.session-head .chip.branch.wt', { hasText: 'wt-CORE-1' }).waitFor({ timeout: 15000 });
    await page.locator('.session-head .chip.branch.wt', { hasText: 'feature/CORE-1' }).waitFor({ timeout: 15000 });
    await page.locator('.session-row.on .session-sub', { hasText: 'wt feature/CORE-1' }).waitFor();
    // Reading in the main checkout, or a command run from there, does not move the work back.
    await post({ file_path: path.join(REPO, 'README.md') }, 'Read');
    await post({ command: 'git log -1' });
    await page.waitForTimeout(1500);
    if (state().sessions.find((x) => x.id === id).workPath !== wt) throw new Error('a read in the main checkout cleared the worktree');
    // Writing there does.
    await post({ file_path: path.join(REPO, 'README.md') }, 'Edit');
    await waitFor('the worktree to be cleared', () => state().sessions.find((x) => x.id === id).workPath === '', 8000);
    await post({ file_path: path.join(wt, 'README.md') }, 'Read');
    await waitFor('the worktree again, from a file path', () => state().sessions.find((x) => x.id === id).workPath === wt, 8000);
    // Per turn: a turn that touched the worktree keeps it, a turn of talk only keeps it, and a turn
    // that used tools but stayed out of every worktree forgets it when it ends.
    const event = (name) => typeInTerminal(`curl -s -X POST --data-binary '{}' "$RP_HOOK_URL/${name}"`);
    await event('prompt');
    await post({ command: `git -C ${wt} status` });
    await event('stop');
    await event('prompt');
    await event('stop');
    await page.waitForTimeout(1500);
    if (state().sessions.find((x) => x.id === id).workPath !== wt) throw new Error('a turn in the worktree, or of talk only, cleared it');
    await event('prompt');
    await post({ file_path: path.join(REPO, 'README.md') }, 'Read');
    await post({ command: 'git log -1' });
    await page.waitForTimeout(1500);
    if (state().sessions.find((x) => x.id === id).workPath !== wt) throw new Error('cleared before the turn ended');
    await event('stop');
    await waitFor('a turn outside the worktree to clear it', () => state().sessions.find((x) => x.id === id).workPath === '', 8000);
    // In, a change, out, all in one turn (the user's test): the last command was in the main
    // checkout, so the chip goes when the turn ends.
    await event('prompt');
    await post({ command: `cd ${wt} && touch wranglr-test.tmp && sleep 0 && rm wranglr-test.tmp` });
    await waitFor('the worktree while in it', () => state().sessions.find((x) => x.id === id).workPath === wt, 8000);
    await post({ command: 'git branch --show-current' });
    await event('stop');
    await waitFor('in and out in one turn to clear it', () => state().sessions.find((x) => x.id === id).workPath === '', 8000);
    // A turn ending on a file outside any repository (Claude's memory, a skill) keeps it.
    await event('prompt');
    await post({ command: `git -C ${wt} status` });
    await post({ file_path: '/etc/hosts' }, 'Read');
    await event('stop');
    await page.waitForTimeout(1500);
    if (state().sessions.find((x) => x.id === id).workPath !== wt) throw new Error('a file outside every repository cleared it');
    // Nor does a command that works in no folder (a curl, gh) at the end of the turn.
    await event('prompt');
    await post({ command: `git -C ${wt} status` });
    await post({ command: 'curl -s https://jira.invalid | jq .key' });
    await event('stop');
    await page.waitForTimeout(1500);
    if (state().sessions.find((x) => x.id === id).workPath !== wt) throw new Error('a curl at the end cleared it');
    // Back to the main checkout, so only the worktree session carries CORE-1 for the next checks.
    await post({ file_path: path.join(REPO, 'README.md') }, 'Write');
    await waitFor('the worktree to be cleared again', () => state().sessions.find((x) => x.id === id).workPath === '', 8000);
    // An interrupted turn (Esc) sends no Stop hook; Claude's title going back to ✳ ends it.
    // (The hidden window counts as not looking, so the row says "done"; the log tells the state.)
    const idled = () => log.includes(`[hook] ${id} idle from the title`);
    await event('prompt');
    await typeInTerminal(`printf '\\033]0;\\342\\227\\220 Counting\\007'`);
    await page.waitForTimeout(2500);
    if (idled()) throw new Error('a spinner title ended the turn');
    // The sleep keeps zsh from setting its own title over it, as it cannot while Claude runs.
    await typeInTerminal(`printf '\\033]0;\\342\\234\\263 Counting\\007'; sleep 4`);
    await waitFor('the title to end the interrupted turn', idled, 6000);
    await page.waitForTimeout(2500);
    // Esc on a permission request: no hook, the title keeps spinning, but the transcript ends
    // with the interrupt. "Needs you" must end.
    const conv = '0e2e0e2e-1111-4222-8333-944445555666';
    const folder = path.join(os.homedir(), '.claude', 'projects', '-x-wranglr-e2e-interrupt');
    fs.mkdirSync(folder, { recursive: true });
    const transcript = path.join(folder, `${conv}.jsonl`);
    fs.writeFileSync(transcript, JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 60000).toISOString(), message: { role: 'user', content: 'an older message' } }) + '\n');
    await typeInTerminal(`curl -s -X POST --data-binary '{"session_id":"${conv}"}' "$RP_HOOK_URL/prompt"`);
    await typeInTerminal(`curl -s -X POST --data-binary '{"message":"Claude needs your permission to use Bash"}' "$RP_HOOK_URL/notify"`);
    await waitFor('the permission request to arrive', () => hooks(id, 'notify') >= 1, 5000);
    await page.waitForTimeout(2500);
    if (log.includes(`[hook] ${id} idle from the transcript`)) throw new Error('ended before the interrupt was written');
    fs.appendFileSync(transcript, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }) + '\n');
    await waitFor('the transcript to end "needs you"', () => log.includes(`[hook] ${id} idle from the transcript`), 6000);
    // "Working" with no turn behind it: the title already waits (✳) and never spins.
    await typeInTerminal(`printf '\\033]0;\\342\\234\\263 Idle\\007'; curl -s -X POST --data-binary '{}' "$RP_HOOK_URL/prompt"; sleep 10`);
    await page.waitForTimeout(3000);
    if (log.includes(`[hook] ${id} idle from a waiting title`)) throw new Error('stale too early');
    await waitFor('a stale "working" to end', () => log.includes(`[hook] ${id} idle from a waiting title`), 8000);
    await page.waitForTimeout(3000);
    // Subagents still running when a turn ends (the Stop hook's background_tasks): the state stays
    // "ready", "2 agents · 1 task" stands beside it, and it goes once the list comes back empty.
    const tasks = [
      { id: 'a1', type: 'subagent', status: 'running', description: 'review bugs', agent_type: 'general-purpose' },
      { id: 'a2', type: 'subagent', status: 'running', description: 'review perf', agent_type: 'general-purpose' },
      { id: 'a3', type: 'subagent', status: 'completed', description: 'already back' },
      { id: 'b1', type: 'shell', status: 'running', description: 'npm test', command: 'npm test' },
    ];
    // The hidden window never has focus, so every finished turn would say "Done": none may while agents run.
    const dones = () => (log.match(/\[notify\] Done: /g) || []).length;
    const donesBefore = dones();
    await typeInTerminal(`curl -s -X POST --data-binary '{}' "$RP_HOOK_URL/prompt"; curl -s -X POST --data-binary '${JSON.stringify({ background_tasks: tasks })}' "$RP_HOOK_URL/stop"`);
    // Only running work counts: the completed agent is left out. The tag lives in the window, not in state.json.
    // The sidebar's narrow line names the agents only; the header has the tasks as well.
    await page.locator('.session-row.on .session-sub .bg-work.agents', { hasText: /^2 agents$/ }).waitFor({ timeout: 5000 });
    await page.locator('.session-head .bg-work.agents', { hasText: '2 agents · 1 task' }).waitFor({ timeout: 5000 });
    await shot('10-agents');
    // On the Dashboard it counts as working (Claude itself still waits); a click opens it again. The
    // hidden window never has focus, so earlier turns left it "done": a click in the sidebar sees it,
    // as the user would (a session that needs the user is listed under Needs you instead).
    await page.locator('.session-row.on').click();
    await waitFor('the done mark to go', async () => !(await page.locator('.session-row.on .session-sub', { hasText: /^done/ }).count()), 5000);
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
    const workingRow = page.locator('.card', { has: page.locator('h2', { hasText: 'Working' }) }).locator('.today-row', { has: page.locator('.bg-work.agents', { hasText: '2 agents · 1 task' }) });
    await workingRow.waitFor({ timeout: 5000 });
    if (!(await workingRow.locator('.today-when').innerText()).startsWith('ready')) throw new Error('a session waiting on its agents does not say "ready" in Working');
    if (await page.locator('.card', { has: page.locator('h2', { hasText: 'Recent' }) }).locator('.bg-work').count()) throw new Error('a session with running agents is also under Recent');
    await shot('11-agents-dashboard');
    await workingRow.locator('.today-open').click();
    await waitFor('the session to open again', () => selectedId() === id, 5000);
    // One agent reports back: Claude takes a turn (a prompt hook) and ends it with one left.
    await typeInTerminal(`curl -s -X POST --data-binary '{}' "$RP_HOOK_URL/prompt"; curl -s -X POST --data-binary '${JSON.stringify({ background_tasks: [tasks[1]] })}' "$RP_HOOK_URL/stop"`);
    await page.locator('.session-row.on .session-sub .bg-work.agents', { hasText: /^1 agent$/ }).waitFor({ timeout: 5000 });
    if (dones() !== donesBefore) throw new Error('"Done" was announced while subagents still ran');
    await typeInTerminal(`curl -s -X POST --data-binary '{}' "$RP_HOOK_URL/prompt"; curl -s -X POST --data-binary '{"background_tasks":[]}' "$RP_HOOK_URL/stop"`);
    await waitFor('the background tag to go', async () => (await page.locator('.session-row.on .bg-work').count()) === 0, 5000);
    await waitFor('"Done" once nothing runs any more', () => dones() === donesBefore + 1, 5000);
    // The fake tool hooks made the app think Claude runs in this terminal; tell it Claude left.
    await typeInTerminal(`curl -s -X POST --data-binary '{}' "$RP_HOOK_URL/end"`);
    await waitFor('Claude to count as gone', () => !state().sessions.find((x) => x.id === id).claudeActive, 8000);
    await page.waitForTimeout(500);
    await page.locator('.session-row', { hasText: 'CORE-1' }).filter({ has: page.locator('.ticket') }).first().click();
    if (selectedId() !== worktreeSession) throw new Error('did not get back to the worktree session');
    return 'cd -> worktree, read in main keeps it, write in main clears it, at a turn\'s end its last repository decides (in and out in one turn clears it)';
  });

  await check('git panel (⌘B) shows the worktree branch', async () => {
    await page.keyboard.press('Meta+B');
    await page.locator('.gitpanel').getByText('feature/CORE-1').waitFor({ timeout: 10000 });
  });

  await check('click a changed file: its diff opens over the terminal, Esc closes it', async () => {
    const wt = path.join(FIX, 'repo-worktrees', 'wt-CORE-1');
    fs.appendFileSync(path.join(wt, 'README.md'), 'added by the e2e test\n');
    await page.locator('.gitpanel .change', { hasText: 'README.md' }).click({ timeout: 10000 });
    await page.locator('.diff .d-line.add', { hasText: 'added by the e2e test' }).waitFor({ timeout: 5000 });
    await page.locator('.diff .diff-stat', { hasText: '+1' }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.diff').waitFor({ state: 'detached', timeout: 3000 });
  });

  await check('git history: every commit of the branch, drawn as a graph; a click shows the commit', async () => {
    await page.locator('.panel-tabs').getByRole('tab', { name: 'History' }).click();
    const row = page.locator('.log-row', { hasText: 'init' });
    await row.waitFor({ timeout: 5000 });
    if (!(await row.locator('.log-author', { hasText: 'e2e' }).count())) throw new Error('author missing');
    if (!(await page.locator('.log-row svg.graph circle').count())) throw new Error('no graph drawn');
    await row.click();
    await page.locator('.diff .d-file', { hasText: 'README.md' }).waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.locator('.panel-tabs').getByRole('tab', { name: /Changes/ }).click();
  });

  await check('the git panel can be made wider', async () => {
    const handle = page.locator('.gitpanel .resizer');
    const before = (await page.locator('.gitpanel').boundingBox()).width;
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + 4, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x - 196, box.y + 200, { steps: 8 });
    await page.mouse.up();
    const after = (await page.locator('.gitpanel').boundingBox()).width;
    if (after < before + 150) throw new Error(`width ${before} -> ${after}`);
    return `${Math.round(before)} -> ${Math.round(after)} px`;
  });

  await check('a project gets a colour; the menu changes it', async () => {
    const before = state().projects[0].color;
    if (!before) throw new Error('no colour');
    await page.locator('.project-row', { hasText: 'repo' }).click({ button: 'right' });
    const other = page.locator('.menu .swatch:not(.on)').first();
    await other.click();
    await waitFor('the new colour', () => state().projects[0].color !== before, 3000);
    return `${before} -> ${state().projects[0].color}`;
  });

  await check('light theme; the terminal stays dark', async () => {
    if (state().settings.theme !== 'dark') throw new Error('did not start dark');
    await page.keyboard.press('Meta+,');
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('button', { name: 'Light' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await waitFor('the page to turn light', async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', 3000);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const term = await page.evaluate(() => getComputedStyle(document.querySelector('.term-area')).backgroundColor);
    if (term !== 'rgb(18, 18, 18)') throw new Error(`the terminal turned ${term}`);
    await shot('5-light');
    return `body ${bg}, terminal ${term}`;
  });

  await check('back to dark', async () => {
    await page.keyboard.press('Meta+,');
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Dark' }).click();
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Save' }).click();
    await waitFor('the page to turn dark', async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 3000);
  });

  await check('test notification plays the sound', async () => {
    await page.keyboard.press('Meta+,');
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Send a test notification' }).click();
    await waitFor('the chime', () => log.includes('[chime] done'), 3000);
    await page.keyboard.press('Escape');
  });

  await check('rename by double-click; empty title goes back to Claude\'s', async () => {
    await page.locator('.head-title').dblclick();
    await page.locator('form.rename input[aria-label="Title"]').fill('Renamed');
    await page.locator('form.rename').getByRole('button', { name: 'Save' }).click();
    await page.locator('.session-row', { hasText: 'Renamed' }).waitFor();
    if (sessionByTitle('Renamed')?.id !== worktreeSession) throw new Error('not stored');
    // The ticket field shows the ticket as seen; emptied, the session shows none, although its
    // branch (feature/CORE-1) names one. Typed back, it follows the branch again.
    const row = page.locator('.session-row', { hasText: 'Renamed' });
    await page.locator('.head-title').dblclick();
    const field = page.locator('form.rename input[aria-label="Ticket"]');
    if ((await field.inputValue()) !== 'CORE-1') throw new Error(`ticket field shows "${await field.inputValue()}"`);
    await field.fill('');
    await page.locator('form.rename').getByRole('button', { name: 'Save' }).click();
    await waitFor('the ticket to go', async () => (await row.locator('.ticket').count()) === 0, 5000);
    if (!sessionByTitle('Renamed')?.ticketOff) throw new Error('ticketOff not stored');
    await page.locator('.head-title').dblclick();
    await field.fill('core-1');
    await page.locator('form.rename').getByRole('button', { name: 'Save' }).click();
    await row.locator('.ticket', { hasText: 'CORE-1' }).waitFor({ timeout: 5000 });
    const back = sessionByTitle('Renamed');
    if (back.ticket !== '' || back.ticketOff) throw new Error(`stored ${JSON.stringify({ ticket: back.ticket, ticketOff: back.ticketOff })}`);
    return 'renamed; ticket emptied shows none, typed back follows the branch';
  });

  await check('search everything said (⌘P): finds the conversation by its words, with the words marked', async () => {
    await page.keyboard.press('Meta+P');
    await page.locator('#cq').fill('exactly one word: alpha');
    await page.locator('.conv-snippet mark', { hasText: 'exactly one word: alpha' }).first().waitFor({ timeout: 20000 });
    await page.locator('.session-row', { hasText: 'Renamed' }).click();
  });

  await check('split: another session on the right, then closed; the session stays', async () => {
    const other = page.locator('.session-row', { hasNotText: 'Renamed' }).first();
    const title = (await other.locator('.session-title').innerText()).trim();
    await other.click({ button: 'right' });
    await page.locator('.menu').getByRole('button', { name: 'Open on the right' }).click();
    await page.locator('.split-pane .split-title', { hasText: title }).waitFor({ timeout: 5000 });
    if ((await page.locator('.split-pane .term-host').count()) !== 1) throw new Error('no terminal on the right');
    const n = state().sessions.length;
    await page.getByRole('button', { name: 'Close the right pane' }).click();
    await page.locator('.split-pane').waitFor({ state: 'detached', timeout: 3000 });
    if (state().sessions.length !== n) throw new Error('closing the pane closed the session');
    return `"${title}" on the right`;
  });

  await check('skills (⌘K): groups, search, favourite, Tab types into Claude', async () => {
    await page.keyboard.press('Meta+K');
    const input = page.getByPlaceholder('Run a skill…');
    await input.waitFor();
    await page.locator('.palette-section', { hasText: 'Your skills' }).waitFor();
    const total = await page.locator('.palette-row').count();
    await input.fill(SKILL);
    const top = await page.locator('.palette-row').first().locator('.palette-name').innerText();
    if (top !== `/${SKILL}`) throw new Error(`top result ${top}`);
    await page.locator('.palette-row').first().getByRole('button', { name: 'Add to favourites' }).click();
    await waitFor('the favourite to be stored', () => state().settings.favoriteSkills.includes(`/${SKILL}`), 5000);
    await input.fill('');
    await page.locator('.palette-section', { hasText: 'Favourites' }).waitFor();
    await input.fill(SKILL);
    await input.press('Tab');
    await waitFor('the skill to appear in the session', () => output(worktreeSession).includes(`/${SKILL}`), 8000);
    await page.locator('.term-host:visible .xterm-helper-textarea').focus();
    await page.keyboard.press('Control+U');
    return `${total} skills listed`;
  });

  await check('⌘T opens a terminal at once; Start Claude puts Claude in it', async () => {
    const before = state().sessions.length;
    await page.keyboard.press('Meta+T');
    await waitFor('the new terminal', () => state().sessions.length === before + 1, 5000);
    const id = selectedId();
    if (state().sessions.find((x) => x.id === id).cwd !== REPO) throw new Error('not in the project on screen');
    await page.locator('.session-head').getByRole('button', { name: 'Start Claude' }).click();
    await waitFor('Claude to start', () => hooks(id, 'start') >= 1, 60000);
    await page.locator('.session-head', { hasText: 'ready' }).waitFor({ timeout: 10000 });
    return 'terminal -> ready';
  });

  // ---- scheduled tasks ----
  const openScheduled = () => page.locator('.toolbar').getByRole('button', { name: /Scheduled/ }).click();
  let taskSession = '';
  await check('scheduled task with instructions and a step: Run now answers and opens the session', async () => {
    await openScheduled();
    await page.getByRole('button', { name: 'New task' }).first().click();
    await page.getByLabel('Task name').fill('E2E task');
    const run = page.getByRole('button', { name: 'Run now' });
    if (!(await run.isDisabled())) throw new Error('Run now should be disabled without instructions');
    await page.getByLabel('Instructions').fill('Reply with exactly one word: one\n(second line of the instructions)');
    await page.getByRole('button', { name: 'Add step' }).click();
    await page.getByLabel('Step 1', { exact: true }).fill('Reply with exactly one word: two');
    await run.click();
    await page.locator('.toast', { hasText: 'Started: E2E task' }).waitFor({ timeout: 15000 });
    await page.locator('.session-head', { hasText: 'E2E task' }).waitFor({ timeout: 5000 });
    taskSession = selectedId();
    const s = state().sessions.find((x) => x.id === taskSession);
    if (s.projectId !== '' || s.cwd !== GENERAL) throw new Error('a task without a project did not run in the folder for such tasks');
    await waitFor('two turns', () => hooks(taskSession, 'stop') >= 2, 200000);
    if (!output(taskSession).includes('two')) throw new Error('the step was never sent');
    await shot('2-task');
    return 'instructions -> step';
  });

  await check('runs are listed under Scheduled, and a new run replaces the finished one', async () => {
    if (await page.locator('.project .session-row', { hasText: 'E2E task' }).count()) throw new Error('the run is listed in a project');
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
    await page.locator('.routine-row', { hasText: 'E2E task' }).click();
    await page.locator('.session-head', { hasText: 'E2E task' }).waitFor({ timeout: 5000 });
    await openScheduled();
    await page.locator('.routine-item', { hasText: 'E2E task' }).click();
    await page.getByRole('button', { name: 'Run now' }).click();
    await page.locator('.toast', { hasText: 'Started: E2E task' }).waitFor({ timeout: 15000 });
    const runs = state().sessions.filter((s) => s.routineId && s.title.startsWith('E2E task'));
    if (runs.length !== 1 || runs[0].id === taskSession) throw new Error(`${runs.length} runs kept`);
  });

  await check('time trigger: a task set for the next minute starts on schedule', async () => {
    await openScheduled();
    await page.getByRole('button', { name: 'New task' }).first().click();
    await page.getByLabel('Task name').fill('Timed');
    await page.getByLabel('Instructions').fill('Reply with exactly one word: timed');
    await page.locator('label.option', { hasText: 'At a set time' }).click();
    await page.locator('#rtime').fill(hhmm(1));
    await waitFor('the timed task', () => log.includes('[notify] Routine started: Timed | 1 step · on schedule'), 100000);
  });

  await check('a task set after its time waits for the next day', async () => {
    await page.getByRole('button', { name: 'New task' }).first().click();
    await page.getByLabel('Task name').fill('Late');
    await page.getByLabel('Instructions').fill('Reply with exactly one word: late');
    await page.locator('label.option', { hasText: 'At a set time' }).click();
    await page.locator('#rtime').fill(hhmm(-120));
    await page.getByText("Today's time has already passed").waitFor({ timeout: 5000 });
    await page.waitForTimeout(2500);
    if (log.includes('Routine started: Late')) throw new Error('it started at once');
  });

  await check('dashboard: cards and the task strip; Working spins only while something works', async () => {
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
    for (const t of ['Needs you', 'My tickets', 'My pull requests', 'To review', 'Working', 'Recent']) await page.locator('.card h2', { hasText: t }).waitFor();
    await page.locator('.card', { hasText: 'My tickets' }).locator('.work-row', { hasText: 'CORE-2' }).waitFor();
    await page.locator('.today-row .proj', { hasText: 'repo' }).first().waitFor({ timeout: 5000 });
    // A ticket stands at the end of the title line, not among the state, time and project below it.
    await page.locator('.today-row .today-head .ticket', { hasText: 'CORE-1' }).first().waitFor({ timeout: 5000 });
    if (await page.locator('.today-row .today-sub .ticket').count()) throw new Error('a ticket is still on the line under the title');
    await page.locator('.strip-item', { hasText: 'E2E task' }).waitFor();
    const workingCard = page.locator('.card', { has: page.locator('h2', { hasText: 'Working' }) });
    const busy = state().sessions.some((s) => s.id && log.includes(`[hook] ${s.id} prompt`) && hooks(s.id, 'prompt') > hooks(s.id, 'stop'));
    if (!busy && (await workingCard.locator('.card-head svg.spin').count())) throw new Error('the Working icon spins with nothing working');
    if (await page.locator('.toolbar').getByRole('button', { name: /End of day/ }).count()) throw new Error('End of day is still in the toolbar');
    await shot('3-today');
  });

  await check('Plans: research a ticket from the Tickets menu; steps, overview file, cleaned Markdown, read-only flags', async () => {
    await page.locator('.toolbar').getByRole('button', { name: /Tickets/ }).click();
    await page.locator('.dropdown .work-row', { hasText: 'CORE-2' }).getByRole('button', { name: 'Research CORE-2' }).click();
    if ((await page.locator('#pticket').inputValue()) !== 'CORE-2') throw new Error('ticket not filled in');
    // A pasted Jira link works as well as the key.
    await page.locator('#pticket').fill('https://example.atlassian.net/jira/software/c/projects/CORE/boards/1?selectedIssue=CORE-2');
    await page.locator('.help', { hasText: 'Ticket CORE-2' }).waitFor({ timeout: 2000 });
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await waitFor('the research to finish', () => state().plans?.[0]?.status === 'done', 30000);
    const plan = state().plans[0];
    if (plan.steps.some((s) => s.status !== 'done')) throw new Error(`steps: ${plan.steps.map((s) => s.status)}`);
    if (!plan.steps[0].events.some((e) => e.kind === 'jira' && e.target === 'CORE-2')) throw new Error(`jira step: ${JSON.stringify(plan.steps[0].events)}`);
    await page.locator('.looked-tickets .ticket', { hasText: 'CORE-2' }).waitFor({ timeout: 5000 });
    await page.locator('.act-row .act-label', { hasText: 'Reads CORE-2' }).waitFor();
    const file = path.join(REPO, 'docs', 'notes', 'CORE-2-research.open.md');
    if (!fs.existsSync(file) || plan.overviewPath !== file) throw new Error('overview not written to docs/notes');
    await page.locator('.md h1', { hasText: 'CORE-2' }).waitFor({ timeout: 5000 });
    await page.locator('.snode.done').nth(2).waitFor();
    await shot('6-plan');
    if (await page.locator('.md img[onerror]').count()) throw new Error('the Markdown was not cleaned');
    if (await page.evaluate(() => window.pwned)) throw new Error('script from the overview ran');
    await page.locator('.plan-file .status-pill', { hasText: 'not ignored by git' }).waitFor();
    // A file reference in the overview opens in the IDE, at its line.
    await page.locator('.md code.file-ref', { hasText: 'README.md:1' }).click();
    await waitFor('the IDE call', () => log.includes(`[ide] ${path.join(REPO, 'README.md')} line 1`), 5000);
    // One conversation over three steps, read-only.
    const calls = fs.readFileSync(path.join(FIX, 'fake-claude.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    if (calls.length !== 3) throw new Error(`${calls.length} claude runs`);
    if (calls[0].args.indexOf('--session-id') < 0 || calls.slice(1).some((c) => c.args[c.args.indexOf('--resume') + 1] !== plan.claudeSessionId)) throw new Error('steps not in one conversation');
    if (calls.some((c) => !c.args.includes('dontAsk') || !c.args.includes('Edit') || c.args.indexOf('--disallowedTools') < 0)) throw new Error('a step was not read-only');
    if (calls.some((c) => !c.args.includes('Bash(gh pr diff:*)') || c.args.some((a) => a.startsWith('Bash(gh api')))) throw new Error('the GitHub CLI reading commands are not allowed, or gh api is');
    await page.locator('.page').getByRole('button', { name: /Open in Claude Code/ }).waitFor();
    // Post to Jira: shown first, then posted (a test run only logs it).
    await page.getByRole('button', { name: /Post to Jira/ }).click();
    const post = page.getByRole('dialog', { name: 'Post to CORE-2' });
    if (!(await post.getByLabel('Comment').inputValue()).includes('In short')) throw new Error('the short comment lacks In short');
    await post.getByRole('button', { name: 'Post to CORE-2' }).click();
    await page.locator('.toast', { hasText: 'Posted to CORE-2' }).waitFor({ timeout: 5000 });
    if (!log.includes('[jira-comment] CORE-2 h2. In short')) throw new Error('the comment was not turned into Jira markup');
    // Removing asks first; Cancel keeps it, Remove takes it off the list and leaves the file.
    await page.getByRole('button', { name: /Remove from the list/ }).click();
    const ask = page.getByRole('dialog', { name: /Remove the run of CORE-2/ });
    await ask.getByRole('button', { name: 'Cancel' }).click();
    if (state().plans.length !== 1) throw new Error('Cancel removed it');
    await page.getByRole('button', { name: /Remove from the list/ }).click();
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    await waitFor('the research to leave the list', () => state().plans.length === 0, 5000);
    if (!fs.existsSync(file)) throw new Error('the overview file went with it');
    fs.rmSync(path.join(REPO, 'docs'), { recursive: true, force: true });
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
    return '3 steps in one conversation, overview written and rendered clean, posted to Jira';
  });

  await check('Plans: a pipeline of your own, made, changed, run and deleted, each removal asked first', async () => {
    await page.locator('.toolbar').getByRole('button', { name: /Plans/ }).click();
    await page.getByRole('button', { name: 'New pipeline' }).click();
    // A new pipeline is only the description box; this one gets its steps by hand.
    if (await page.getByLabel('Pipeline name').count()) throw new Error('a new pipeline shows the editor before it has steps');
    await page.getByRole('button', { name: 'Or write the steps yourself' }).click();
    await page.getByLabel('Pipeline name').fill('E2E pipeline');
    await page.getByRole('button', { name: 'Add step' }).click();
    await page.getByLabel('Step 3 title').fill('Extra');
    await page.getByLabel('Step 3 instructions').fill('Read-only. Look again.');
    await page.getByRole('button', { name: 'Move step 3 up' }).click();
    if ((await page.getByLabel('Step 2 title').inputValue()) !== 'Extra') throw new Error('the step did not move up');
    await page.getByRole('button', { name: 'Remove step 2' }).click();
    const ask = page.getByRole('dialog', { name: /Remove step 2/ });
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Remove step 2' }).click();
    await ask.getByRole('button', { name: 'Remove step' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await waitFor('the pipeline to be stored', () => state().settings.pipelines.some((p) => p.name === 'E2E pipeline' && p.steps.length === 2), 5000);
    // Run it.
    await page.getByRole('button', { name: 'New run' }).click();
    await page.locator('.pipe-card', { hasText: 'E2E pipeline' }).click();
    await page.locator('#pticket').fill('anything at all');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await waitFor('the run to finish', () => state().plans?.[0]?.pipelineName === 'E2E pipeline' && state().plans[0].status === 'done', 30000);
    const file = path.join(REPO, 'docs', 'notes', 'anything-at-all-overview.open.md');
    if (!fs.existsSync(file)) throw new Error('its overview was not written');
    await page.locator('.snode').nth(1).waitFor();
    if ((await page.locator('.snode').count()) !== 2) throw new Error('the run does not show its 2 steps');
    // Delete it.
    await page.locator('.routine-item', { hasText: 'E2E pipeline' }).last().click();
    await page.getByRole('button', { name: /Delete pipeline/ }).click();
    await page.getByRole('dialog', { name: /Delete "E2E pipeline"/ }).getByRole('button', { name: 'Delete pipeline' }).click();
    await waitFor('the pipeline to be gone', () => !state().settings.pipelines.some((p) => p.name === 'E2E pipeline'), 5000);
    if (state().settings.pipelines.length !== 3) throw new Error('a built-in pipeline went missing');
    fs.rmSync(path.join(REPO, 'docs'), { recursive: true, force: true });
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
    return 'made, step moved and removed (asked), run with 2 steps, deleted (asked)';
  });

  await check('Plans: a pipeline written by Claude from a description in plain words', async () => {
    await page.locator('.toolbar').getByRole('button', { name: /Plans/ }).click();
    await page.getByRole('button', { name: 'New pipeline' }).click();
    // Not offered for a run while it has no steps.
    await page.getByRole('button', { name: 'New run' }).click();
    if (await page.locator('.pipe-card', { hasText: 'New pipeline' }).count()) throw new Error('a pipeline without steps is offered for a run');
    await page.locator('.routine-item', { hasText: 'New pipeline' }).last().click();
    await page.getByLabel('Describe the pipeline').fill('take the ticket and tell me which customers it touches');
    await shot('7-describe');
    // No steps yet, so nothing to replace: generated without asking.
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    // Go to another pipeline while it generates: that one stays as it is, the result waits for its own.
    await page.locator('.routine-item', { hasText: 'Research a ticket' }).click();
    await page.locator('.routine-item', { hasText: 'Steps ready, not saved' }).waitFor({ timeout: 20000 });
    if ((await page.getByLabel('Pipeline name').inputValue()) !== 'Research a ticket') throw new Error('the generated steps landed in another pipeline');
    if (await page.getByText('Generating…').count()) throw new Error('another pipeline shows the generation');
    await page.locator('.routine-item', { hasText: 'Steps ready, not saved' }).click();
    await waitFor('the drafted name', async () => (await page.getByLabel('Pipeline name').inputValue().catch(() => '')) === 'Customer impact', 5000);
    if ((await page.getByLabel('Step 3 title').inputValue()) !== 'Overview') throw new Error('the steps were not written');
    if (!(await page.getByRole('checkbox', { name: /It is a Jira ticket/ }).isChecked())) throw new Error('the ticket input was not set');
    if ((await page.locator('#pfile').inputValue()) !== 'customer-impact') throw new Error('the file suffix was not cleaned');
    const draftCall = fs.readFileSync(path.join(FIX, 'fake-claude.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((c) => c.prompt.startsWith('Design a Wranglr pipeline'));
    if (!draftCall?.args.includes('--no-session-persistence') || draftCall.args[draftCall.args.indexOf('--tools') + 1] !== '') throw new Error('the draft ran with tools or a saved conversation');
    // Now there are steps: generating again asks first.
    await page.getByRole('button', { name: 'Generate the steps again from a description' }).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await page.getByRole('dialog', { name: /Replace the steps/ }).getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await waitFor('the drafted pipeline to be stored', () => state().settings.pipelines.some((p) => p.name === 'Customer impact' && p.steps.length === 3 && p.ticketInput), 5000);
    await page.getByRole('button', { name: /Delete pipeline/ }).click();
    await page.getByRole('dialog', { name: /Delete "Customer impact"/ }).getByRole('button', { name: 'Delete pipeline' }).click();
    await waitFor('the drafted pipeline to be gone', () => !state().settings.pipelines.some((p) => p.name === 'Customer impact'), 5000);
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
    return 'drafted from a plain sentence, ticket input and 3 steps, rewrite asked first, saved, deleted';
  });

  await check('GitHub through gh: switched on in Settings, its PRs join the lists with checks, reviews and conflicts', async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('checkbox', { name: /Pull requests from GitHub/ }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    // The PR lists are not stored in state.json: read them off the dashboard.
    const mine = page.locator('.card .work-row', { hasText: 'Add search to the docs' });
    const review = page.locator('.card .work-row', { hasText: 'Faster start-up' });
    await mine.waitFor({ timeout: 10000 });
    const mineText = await mine.innerText();
    if (!/DOC-5/.test(mineText) || !/1\/2/.test(mineText) || !/needs work/.test(mineText) || !(await mine.locator('.build.b-failed').count())) throw new Error(`mine: ${mineText.replace(/\s+/g, ' ')}`);
    const reviewText = await review.innerText();
    if (!/Kim:/.test(reviewText) || !/conflict/.test(reviewText) || !/to review/.test(reviewText) || !(await review.locator('.build.b-running').count())) throw new Error(`review: ${reviewText.replace(/\s+/g, ' ')}`);
    if (!(await page.locator('.card .work-row', { hasText: 'Fix CORE-1' }).count())) throw new Error('the Bitbucket PRs were dropped');
    await page.locator('.statusbar', { hasText: 'GitHub · 1 PR' }).waitFor({ timeout: 3000 });
    await page.locator('.toolbar').getByRole('button', { name: /PRs/ }).click();
    await page.locator('.dropdown .work-row', { hasText: 'Add search to the docs' }).waitFor({ timeout: 3000 });
    await shot('8-github-prs');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('checkbox', { name: /Pull requests from GitHub/ }).uncheck();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await waitFor('the GitHub pull requests to go', async () => !(await page.locator('.card .work-row', { hasText: 'Add search to the docs' }).count()), 10000);
    return 'failed checks, changes requested, 1 of 2 approved, ticket from the branch; conflict and running checks on the review';
  });

  await check('not connected: Tickets menu and card hidden, the dashboard offers to connect; back when connected', async () => {
    const data = JSON.parse(fs.readFileSync(WORK, 'utf8'));
    const { tickets, ...rest } = data;
    fs.writeFileSync(WORK, JSON.stringify(rest));
    await page.locator('.statusbar').getByRole('button', { name: 'Load again' }).click();
    await page.locator('.connect-offer', { hasText: 'Connect Jira' }).waitFor({ timeout: 5000 });
    if (await page.locator('.toolbar').getByRole('button', { name: /Tickets/ }).count()) throw new Error('the Tickets menu shows without Jira');
    if (await page.locator('.card h2', { hasText: 'My tickets' }).count()) throw new Error('the tickets card shows without Jira');
    if (await page.locator('.connect-offer', { hasText: 'GitHub or Bitbucket' }).count()) throw new Error('offers pull requests although Bitbucket is connected');
    await shot('9-connect-offer');
    fs.writeFileSync(WORK, JSON.stringify({ ...rest, tickets }));
    await page.locator('.statusbar').getByRole('button', { name: 'Load again' }).click();
    await page.locator('.toolbar').getByRole('button', { name: /Tickets/ }).waitFor({ timeout: 5000 });
    if (await page.locator('.connect-offer').count()) throw new Error('still offers to connect');
    return 'hidden without Jira, offer shown, back after connecting';
  });

  await check('Bitbucket: a failed build on your PR and a new review ask become notifications', async () => {
    const data = JSON.parse(fs.readFileSync(WORK, 'utf8'));
    data.prs[0].build = 'failed';
    data.reviews.push({ ...data.reviews[0], id: 9, title: 'Another one', url: 'https://git.invalid/9' });
    fs.writeFileSync(WORK, JSON.stringify(data));
    await page.locator('.statusbar').getByRole('button', { name: 'Load again' }).click();
    await waitFor('the notifications', () => log.includes('[notify] Build failed · #7 repo') && log.includes('[notify] Review asked · #9 repo'), 8000);
    return 'build failed, review asked';
  });

  await check('a scheduled task that never ran opens itself, not the first task; right-click Edit does too', async () => {
    await page.locator('.routine-row', { hasText: 'Late' }).click();
    await waitFor('the Late task', async () => (await page.getByLabel('Task name').inputValue().catch(() => '')) === 'Late', 3000);
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
    await page.locator('.routine-row', { hasText: 'Timed' }).click({ button: 'right' });
    for (const item of ['Run now', 'Edit', 'Open the latest run']) await page.locator('.menu-item', { hasText: item }).first().waitFor({ timeout: 3000 });
    await page.locator('.menu-item', { hasText: 'Edit' }).click();
    await waitFor('the Timed task', async () => (await page.getByLabel('Task name').inputValue().catch(() => '')) === 'Timed', 3000);
    await page.locator('.toolbar').getByRole('button', { name: /Dashboard/ }).click();
  });

  await waitFor('running turns to end', () => state().sessions.filter((s) => s.routineId).every((s) => hooks(s.id, 'stop') >= 1), 150000).catch(() => {});

  // ---- restart ----
  const vpnUp = VPN_HOST ? await dns.lookup(VPN_HOST).then(() => true, () => false) : false;
  await check('quit and reopen: terminals come back, Claude resumes where it was', async () => {
    const before = state().sessions.map((s) => s.id);
    await page.locator('.session-row', { hasText: 'Renamed' }).click();
    await page.waitForTimeout(300);
    await app.close();

    // While the app is closed: one task became due two hours ago, another waits for the VPN.
    const s = state();
    const old = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const late = s.settings.routines.find((r) => r.name === 'Late');
    late.armedAt = old;
    // Tried out by hand earlier today: that must not cancel the timed run.
    s.runs.push({ routineId: late.id, sessionId: '', startedAt: new Date(Date.now() - 60 * 1000).toISOString(), reason: 'manual' });
    s.settings.vpnHost = VPN_HOST;
    s.settings.routines.push({ ...late, id: 'r-vpn', name: 'On VPN', instructions: 'Reply with exactly one word: vpn', trigger: 'vpn', time: hhmm(-120), armedAt: old });
    // And a session from the time of the "General" group: it has no project.
    s.sessions.push({ ...s.sessions.find((x) => x.id === projectTerminal), id: 'legacy-general', projectId: '', cwd: GENERAL, title: 'Legacy' });
    s.openProjectIds.push('general');
    saveState(s);

    log = '';
    await launch();
    await page.locator('.session-head', { hasText: 'Renamed' }).waitFor({ timeout: 15000 });
    const now = state().sessions.map((x) => x.id);
    if (before.some((id) => !now.includes(id))) throw new Error('a session is missing');
    await waitFor('Claude to resume in the hand-started session', () => log.includes(`[hook] ${general} start source=resume`), 60000);
    await waitFor('Claude to resume in the worktree session', () => log.includes(`[hook] ${worktreeSession} start source=resume`), 60000);
    await page.locator('.session-row', { has: page.locator('.session-title', { hasText: /.+/ }) }).first().waitFor();
    if (!output(general).includes('alpha')) throw new Error('first conversation not back on screen');
    await page.waitForTimeout(1500);
    if (hooks(projectTerminal, 'start')) throw new Error('the plain terminal got a Claude it never had');
    const legacy = state().sessions.find((x) => x.id === 'legacy-general');
    const home = state().projects.find((x) => x.id === legacy.projectId);
    if (!home || home.path !== GENERAL || home.name !== 'general') throw new Error('the session without a project did not get one');
    await page.locator('.project', { hasText: 'general' }).locator('.session-row', { hasText: 'Legacy' }).waitFor({ timeout: 5000 });
    // What came back on its own is marked until it is opened; the one on screen is not.
    await page.locator('.rail-note', { hasText: 'restored' }).waitFor({ timeout: 5000 });
    if (await page.locator('.session-row.on.restored').count()) throw new Error('the session on screen is marked restored');
    const marked = page.locator('.session-row.restored').first();
    await marked.click();
    await waitFor('the mark to go', async () => !(await page.locator('.session-row.on.restored').count()), 3000);
    await page.locator('.session-row', { hasText: 'Renamed' }).click();
    await shot('4-restart');
    return `${now.length} sessions back`;
  });

  await check('a task missed while the app was closed is caught up', async () => {
    await waitFor('the missed task', () => log.includes('[notify] Routine started: Late | 1 step · caught up after start'), 20000);
  });

  await check('VPN trigger', async () => {
    if (!vpnUp) return VPN_HOST ? `SKIP: ${VPN_HOST} does not resolve, the VPN is not connected` : 'SKIP: set E2E_VPN_HOST to a host that resolves only on your VPN';
    await waitFor('the VPN task', () => log.includes('[notify] Routine started: On VPN | 1 step · you connected to the VPN'), 30000);
    return 'started on a connected VPN';
  });

  await check('notification and sound when a scheduled session finishes', async () => {
    await waitFor('a Done notification', () => /\[notify\] Done: Late/.test(log), 150000);
    if (!log.includes('[chime] done')) throw new Error('no sound');
  });

  await check('Claude sessions on this Mac: resume one into its project', async () => {
    const closed = state().sessions.find((x) => x.id === general);
    await page.locator('.session-row', { hasText: closed.autoTitle }).first().click({ button: 'right' });
    await page.locator('.menu').getByRole('button', { name: 'Close session' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Close session' }).click();
    await waitFor('the session to close', () => !state().sessions.some((x) => x.id === general), 5000);
    await page.locator('.toolbar').getByRole('button', { name: /Resume/ }).click();
    const row = page.locator('.conv', { hasText: closed.autoTitle }).first();
    await row.waitFor({ timeout: 10000 });
    await row.getByRole('button', { name: 'Resume' }).click();
    await waitFor('the resumed session', () => state().sessions.some((x) => x.claudeSessionId === closed.claudeSessionId), 10000);
    const back = state().sessions.find((x) => x.claudeSessionId === closed.claudeSessionId);
    await waitFor('Claude to resume', () => log.includes(`[hook] ${back.id} start source=resume`), 60000);
    if (back.projectId !== closed.projectId) throw new Error('not in its project');
    return `"${closed.autoTitle}" back in its project`;
  });

  await check('close a session from its menu: asks first, Cancel keeps it, then a confirmation toast', async () => {
    const n = state().sessions.length;
    await page.locator('.session-row', { hasText: 'Renamed' }).click({ button: 'right' });
    await page.locator('.menu').getByRole('button', { name: 'Close session' }).click();
    const ask = page.getByRole('dialog', { name: /Close "Renamed"/ });
    await ask.getByRole('button', { name: 'Cancel' }).click();
    if (state().sessions.length !== n) throw new Error('Cancel closed it');
    await page.locator('.session-row', { hasText: 'Renamed' }).click({ button: 'right' });
    await page.locator('.menu').getByRole('button', { name: 'Close session' }).click();
    await ask.getByRole('button', { name: 'Close session' }).click();
    await page.locator('.toast', { hasText: 'Closed: Renamed' }).waitFor({ timeout: 5000 });
    await waitFor('the session to be gone', () => state().sessions.length === n - 1, 5000);
  });

  await check('remove a project: asks first, then removes it and its sessions', async () => {
    await page.locator('.project-row', { hasText: 'repo' }).click({ button: 'right' });
    await page.getByRole('button', { name: 'Remove from the app' }).click();
    const dialog = page.getByRole('dialog', { name: 'Remove repo?' });
    await dialog.getByRole('button', { name: 'Remove project' }).click();
    await page.locator('.project-name', { hasText: 'repo' }).waitFor({ state: 'detached' });
    const s = state();
    if (s.projects.some((x) => x.path === REPO) || s.sessions.some((x) => x.cwd === REPO || x.cwd.startsWith(`${REPO}-worktrees`))) throw new Error('still stored');
    if (!fs.existsSync(path.join(REPO, 'README.md'))) throw new Error('the folder was touched');
  });

  await app.close();

  // Real connectors, not the fixture: a second app with its own data folder, a fake login shell
  // that does not answer the first time it is asked, and a local stand-in for Bitbucket.
  await check('connectors: a login shell that does not answer at first connects without a restart', async () => {
    try {
      execFileSync('/usr/bin/security', ['find-generic-password', '-a', 'wranglr', '-s', 'Wranglr bitbucket token'], { stdio: 'ignore' });
      return 'SKIP: a Bitbucket token is in the keychain; it would connect at once (and go to the local stand-in)';
    } catch {
      // none stored: the token can only come from the shell
    }
    const ud = path.join(FIX, 'userdata-tokens');
    fs.mkdirSync(ud, { recursive: true });
    const once = path.join(FIX, 'shell-asked-once');
    const shellBin = path.join(FIX, 'fake-shell.sh');
    fs.writeFileSync(shellBin, `#!/bin/sh\necho asked >> '${once}.log'\nif [ ! -f '${once}' ]; then touch '${once}'; exit 1; fi\nprintf '__WRANGLR_TOKENS__%s\\0%s\\0%s' '' 'e2e-bitbucket-token' 'e2e@example.com'\n`, { mode: 0o755 });
    const asked = [];
    const server = http.createServer((req, res) => {
      asked.push(req.headers.authorization ?? '');
      res.writeHead(200, { 'content-type': 'application/json', 'x-ausername': 'e2e' });
      res.end('{"values":[]}');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const settings = { bitbucketUrl: `http://127.0.0.1:${server.address().port}`, jiraSite: '', github: false, vpnHost: '', notifications: false, notificationsAsked: true };
    fs.writeFileSync(path.join(ud, 'state.json'), JSON.stringify({ projects: [], sessions: [], selectedSessionId: null, settings }));
    const env = { ...process.env, RP_USER_DATA: ud, RP_HIDDEN: '1', RP_NO_RESUME: '1', RP_DEBUG: '1', RP_SHELL_BIN: shellBin };
    for (const k of ['RP_WORK_FIXTURE', 'JIRA_API_TOKEN', 'ATLASSIAN_API_TOKEN', 'BITBUCKET_API_TOKEN']) delete env[k];
    const started = Date.now();
    const second = await _electron.launch({ executablePath: require('electron'), args: [ROOT], cwd: ROOT, env });
    try {
      const w = await second.firstWindow();
      await w.locator('.rail').waitFor({ timeout: 15000 });
      const bitbucket = w.locator('.statusbar .stat', { hasText: 'Bitbucket' });
      // The first ask fails; a later one (the next reader, or the retry 30 s on) is not refused for
      // good, so Bitbucket connects in the same process, without a restart and without Load again.
      await bitbucket.waitFor({ timeout: 45000 });
      if (!fs.existsSync(once)) throw new Error('the fake shell was never asked');
      const asks = fs.readFileSync(`${once}.log`, 'utf8').trim().split('\n').length;
      if (asks < 2) throw new Error('connected after a single ask that failed');
      if (!asked.includes('Bearer e2e-bitbucket-token')) throw new Error(`Bitbucket was not asked with the shell's token (${asked.length} requests)`);
      return `first ask failed, connected after ${Math.round((Date.now() - started) / 1000)} s and ${asks} asks, no restart`;
    } finally {
      await second.close();
      server.close();
    }
  });
}

try {
  await main();
} catch (e) {
  results.push({ ok: false, name: 'run' });
  console.log(`  FAIL run - ${String(e?.message ?? e).split('\n')[0]}`);
  try {
    await app?.close();
  } catch {
    // ignore
  }
} finally {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'app.log'), log);
  fs.writeFileSync(path.join(OUT, 'app.err.log'), errors);
  cleanup();
  const failed = results.filter((r) => !r.ok);
  const skipped = results.filter((r) => r.skipped);
  console.log(`\n${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped`);
  process.exitCode = failed.length ? 1 : 0;
}
