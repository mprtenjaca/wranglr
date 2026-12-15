// Windows end-to-end smoke test: the parts of the port that only a real Windows run can show.
// Drives the real app (hidden window) with a throwaway repository, PowerShell terminals and real
// Claude Code sessions with one-word prompts, so it needs `claude` and costs a few tokens.
//
//   npm run e2e:win
//
// Fixture: <parent of this checkout>\.wranglr-e2e (Claude must trust the folder; a folder inside one
// Claude already trusts works), removed at the end unless KEEP=1. Screenshots and the app log go
// to e2e\out\win\.
import { _electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = process.env.E2E_FIXTURE || path.join(path.dirname(ROOT), '.wranglr-e2e');
const REPO = path.join(FIX, 'repo');
const UD = path.join(FIX, 'userdata');
const OUT = path.join(ROOT, 'e2e', 'out', 'win');

const results = [];
let log = '';
let errors = '';
let app;
let page;

async function check(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ ok: true, name });
    console.log(`  PASS ${name}${typeof detail === 'string' ? ` - ${detail}` : ''} (${Math.round((Date.now() - started) / 1000)}s)`);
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
const state = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(UD, 'state.json'), 'utf8'));
  } catch {
    return { projects: [], sessions: [], selectedSessionId: null };
  }
};
const output = (id) => {
  try {
    return fs.readFileSync(path.join(UD, `debug-${id}.log`), 'utf8');
  } catch {
    return '';
  }
};
const plain = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
async function waitFor(what, test, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timed out waiting for ${what}`);
}
const hooks = (id, event) => (log.match(new RegExp(`\\[hook\\] ${id} ${event}\\b`, 'g')) || []).length;
const selectedId = () => state().selectedSessionId;
async function typeInTerminal(text) {
  await page.locator('.term-host:visible .xterm-helper-textarea').focus();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/**
 * A fresh fixture folder is not trusted yet: Claude asks first. Answers "Yes, I trust this folder"
 * once it shows, for as long as `until` is false.
 */
async function trustWhenAsked(id, until, timeout = 180000) {
  const end = Date.now() + timeout;
  let answeredAt = 0;
  while (Date.now() < end) {
    if (await until()) return;
    // ConPTY draws spaces as cursor moves, so the words are compared without them. A key pressed
    // before the menu takes input is lost: asked again after a few seconds without a turn.
    const asked = plain(output(id)).replace(/\s+/g, '').includes('Yes,Itrustthisfolder');
    if (asked && Date.now() - answeredAt > 6000 && !hooks(id, 'start')) {
      await page.locator('.term-host:visible .xterm-helper-textarea').focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      answeredAt = Date.now();
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('timed out waiting for the turn to end');
}

async function launch() {
  log += '\n--- launch ---\n';
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [ROOT],
    cwd: ROOT,
    env: { ...process.env, RP_USER_DATA: UD, RP_DEBUG: '1', RP_HIDDEN: '1', RP_E2E_PICK_FOLDER: REPO, RP_NO_WORK: '1' },
  });
  app.process().stdout.on('data', (d) => (log += d.toString()));
  app.process().stderr.on('data', (d) => (errors += d.toString()));
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.locator('.rail').waitFor({ timeout: 15000 });
}

function setupFixture() {
  fs.rmSync(FIX, { recursive: true, force: true });
  fs.mkdirSync(REPO, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', REPO, '-c', 'user.name=e2e', '-c', 'user.email=e2e@localhost', ...a], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(REPO, 'README.md'), '# e2e fixture\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  git('worktree', 'add', '-q', '-b', 'feature/WT-1', path.join(FIX, 'repo-wt'));
}

function cleanup() {
  if (process.env.KEEP) return;
  try {
    fs.rmSync(FIX, { recursive: true, force: true });
  } catch (e) {
    console.log(`  (fixture not removed: ${e.message})`);
  }
  const projects = path.join(os.homedir(), '.claude', 'projects');
  for (const d of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (d.includes('-wranglr-e2e')) fs.rmSync(path.join(projects, d), { recursive: true, force: true });
  }
}

async function main() {
  if (process.platform !== 'win32') throw new Error('This test is for Windows; on macOS run npm run e2e.');
  setupFixture();
  await launch();
  console.log('Wranglr Windows smoke test');

  let term = '';
  await check('add project opens a PowerShell terminal in the repository', async () => {
    await page.getByText('Add your first project').waitFor({ timeout: 10000 });
    await page.locator('.welcome').getByRole('button', { name: 'Add project' }).click();
    await waitFor('the project session', () => state().sessions.some((x) => x.cwd === REPO), 8000);
    term = state().sessions.find((x) => x.cwd === REPO).id;
    await waitFor('a prompt', () => plain(output(term)).includes('PS '), 30000);
    await typeInTerminal('Write-Output ("wranglr-" + (40 + 2))');
    await waitFor('the command output', () => plain(output(term)).includes('wranglr-42'), 15000);
    return 'PS prompt, command ran';
  });

  await check('the claude wrapper is defined in the terminal', async () => {
    await typeInTerminal('Write-Output ("kind-" + (Get-Command claude).CommandType)');
    await waitFor('the command type', () => /kind-Function/.test(plain(output(term))), 15000);
  });

  await check('a Bash path (/c/...) in a tool call moves the session into the worktree', async () => {
    const wt = path.join(FIX, 'repo-wt');
    const bashPath = '/' + wt[0].toLowerCase() + wt.slice(2).replaceAll('\\', '/');
    const body = JSON.stringify({ cwd: REPO, tool_name: 'Bash', tool_input: { command: `cd "${bashPath}" && git status` } });
    // What Claude Code's PostToolUse hook sends, posted from the terminal (PowerShell, not curl).
    await typeInTerminal(`Invoke-RestMethod -Method Post -Uri "$env:RP_HOOK_URL/tool" -Body '${body.replace(/'/g, "''")}' | Out-Null`);
    await waitFor('the worktree to be recorded', () => path.normalize(state().sessions.find((x) => x.id === term).workPath || '.') === path.normalize(wt), 10000);
    // The session is back in its own checkout when a file there is written.
    const edit = JSON.stringify({ cwd: REPO, tool_name: 'Edit', tool_input: { file_path: REPO.replaceAll('\\', '/') + '/README.md' } });
    await typeInTerminal(`Invoke-RestMethod -Method Post -Uri "$env:RP_HOOK_URL/tool" -Body '${edit}' | Out-Null`);
    await waitFor('the worktree to be cleared', () => !state().sessions.find((x) => x.id === term).workPath, 10000);
    return bashPath;
  });

  await check('claude typed by hand is tracked (hooks through Git Bash)', async () => {
    await typeInTerminal("claude 'Reply with exactly one word: alpha'");
    await trustWhenAsked(term, () => hooks(term, 'stop') >= 1);
    if (!hooks(term, 'start') || !hooks(term, 'prompt')) throw new Error('missing start or prompt hook');
    const s = state().sessions.find((x) => x.id === term);
    if (!s.claudeActive || !/^[0-9a-f-]{36}$/.test(s.claudeSessionId)) throw new Error('session not marked as running Claude');
    await shot('1-claude-by-hand');
    return 'start -> prompt -> stop';
  });

  await check('the waiting title (✳) comes through ConPTY', async () => {
    await waitFor('the ✳ title', () => /\x1b\](?:0|2);\s*✳/.test(output(term)), 20000);
  });

  let started = '';
  await check('new session (Ctrl+Shift+N) starts Claude with a prompt holding quotes', async () => {
    await page.keyboard.press('Control+Shift+N');
    const dialog = page.getByRole('dialog', { name: /New session/ });
    await dialog.waitFor({ timeout: 5000 });
    await dialog.locator('#sprompt').fill(`Reply with exactly this text and nothing else: "beta" it's`);
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 20000 });
    started = selectedId();
    await trustWhenAsked(started, () => hooks(started, 'stop') >= 1);
    const said = plain(output(started));
    if (!said.includes('"beta" it\'s')) throw new Error('the prompt did not reach Claude intact');
    return 'prompt intact, prompt -> stop';
  });

  await check('after a restart the Claude sessions resume', async () => {
    await app.close();
    await launch();
    const resumed = (id) => log.includes(`[hook] ${id} start source=resume`);
    await waitFor('both sessions to resume', () => resumed(term) && resumed(started), 120000);
    await shot('2-resumed');
    return 'start source=resume in both';
  });

  await check('the taskbar shortcut labels say Ctrl+Shift', async () => {
    const label = await page.locator('.toolbar kbd').first().innerText();
    if (label !== 'Ctrl+Shift+K') throw new Error(`label: ${label}`);
  });

  await app.close();
  cleanup();
  fs.writeFileSync(path.join(OUT, 'app.log'), log);
  fs.writeFileSync(path.join(OUT, 'app.err.log'), errors);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  try {
    await app?.close();
  } catch {
    // already closed
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'app.log'), log);
  fs.writeFileSync(path.join(OUT, 'app.err.log'), errors);
  cleanup();
  process.exit(1);
});
