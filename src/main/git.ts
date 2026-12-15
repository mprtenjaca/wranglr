import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { GitChange, GitInfo, GitLogLine, GitText } from '../shared/types';
import { childEnv } from './terminals';

/** Longest text handed to the window; a diff beyond it is cut and marked as such. */
const MAX_TEXT = 600_000;
const FIELD = '\x1f';
const RECORD = '\x1e';

/**
 * Runs git in a folder. Reads never take the index lock (GIT_OPTIONAL_LOCKS=0): the panel refreshes
 * on a timer and must not get in the way of a git command the user or Claude runs at that moment.
 * `okCodes` lists exit codes that still mean success (`git diff --no-index` answers 1 for "differs").
 */
function git(cwd: string, args: string[], timeout = 15000, okCodes: number[] = [0]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', cwd, ...args], { windowsHide: true, env: { ...childEnv(), GIT_OPTIONAL_LOCKS: '0' }, timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? ((err as unknown as { code: number }).code) : 1) : 0;
      if (err && !okCodes.includes(code)) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}

function capped(text: string): GitText {
  return text.length > MAX_TEXT ? { text: text.slice(0, MAX_TEXT), truncated: true } : { text, truncated: false };
}

export async function gitInfo(cwd: string): Promise<GitInfo> {
  try {
    const [branch, last, status, counts] = await Promise.all([
      // symbolic-ref also names the branch of a repository without commits yet
      git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => git(cwd, ['rev-parse', '--short', 'HEAD'])),
      git(cwd, ['log', '-1', '--format=%h  %s']).catch(() => ''),
      git(cwd, ['status', '--porcelain=v1', '--untracked-files=normal']),
      git(cwd, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD']).catch(() => '0\t0'),
    ]);
    const [behind, ahead] = counts.trim().split(/\s+/).map((n) => Number(n) || 0);
    const changes = status
      .split('\n')
      .filter(Boolean)
      .slice(0, 300)
      .map((line) => ({ status: line.slice(0, 2).trim() || '?', path: line.slice(3) }));
    return { ok: true, branch: branch.trim(), lastCommit: last.trim(), ahead: ahead ?? 0, behind: behind ?? 0, changes };
  } catch {
    return { ok: false, branch: '', lastCommit: '', ahead: 0, behind: 0, changes: [] };
  }
}

/**
 * The branch a folder is on, and whether the folder is a linked worktree (its git dir is not the
 * repository's common one). Empty outside a repository.
 */
export async function gitHead(cwd: string): Promise<{ branch: string; worktree: boolean }> {
  try {
    const [branch, dirs] = await Promise.all([
      git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], 5000).catch(() => git(cwd, ['rev-parse', '--short', 'HEAD'], 5000)),
      git(cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], 5000),
    ]);
    const [gitDir, commonDir] = dirs.trim().split('\n');
    return { branch: branch.trim(), worktree: !!gitDir && !!commonDir && gitDir !== commonDir };
  } catch {
    return { branch: '', worktree: false };
  }
}

/** The repository a folder belongs to: its top folder, and whether that is a linked worktree. Null outside git. */
export async function gitWhere(dir: string): Promise<{ top: string; worktree: boolean } | null> {
  try {
    const out = await git(dir, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'], 5000);
    const [top, gitDir, commonDir] = out.trim().split('\n');
    if (!top) return null;
    return { top, worktree: !!gitDir && !!commonDir && gitDir !== commonDir };
  } catch {
    return null;
  }
}

/** The file a status line names: the new name of a rename, without the quotes git adds around odd names. */
function changedPath(change: GitChange): string {
  const name = change.path.includes(' -> ') ? change.path.split(' -> ').pop()! : change.path;
  return name.replace(/^"(.*)"$/, '$1');
}

/** What a change did, against the last commit. A new file shows whole; a new folder lists its files. */
export async function gitDiff(cwd: string, change: GitChange): Promise<GitText> {
  const file = changedPath(change);
  try {
    if (change.status.startsWith('?')) {
      if (file.endsWith('/')) {
        const list = await git(cwd, ['ls-files', '--others', '--exclude-standard', '--', file]);
        return capped(`New folder, not tracked yet:\n\n${list}`);
      }
      return capped(await git(cwd, ['diff', '--no-index', '--', '/dev/null', file], 15000, [0, 1]));
    }
    return capped(await git(cwd, ['diff', 'HEAD', '--', file]).catch(() => git(cwd, ['diff', '--', file])));
  } catch (e) {
    return { text: `Could not read the change:\n${String((e as Error).message)}`, truncated: false };
  }
}

/** The branch the folder is on, newest commit first, with git's own graph drawing in front of each line. */
export async function gitLog(cwd: string, limit = 200): Promise<GitLogLine[]> {
  const format = `${RECORD}%H${FIELD}%h${FIELD}%an${FIELD}%aI${FIELD}%s${FIELD}%D`;
  let out = '';
  try {
    out = await git(cwd, ['log', '--graph', '-n', String(limit), `--format=${format}`]);
  } catch {
    return [];
  }
  return out
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const at = line.indexOf(RECORD);
      if (at < 0) return { graph: line };
      const [hash, short, author, date, subject, refs] = line.slice(at + 1).split(FIELD);
      return {
        graph: line.slice(0, at),
        commit: {
          hash,
          short,
          author,
          date,
          subject,
          refs: (refs ?? '')
            .split(', ')
            .map((r) => r.replace(/^HEAD -> /, '').trim())
            .filter((r) => r && r !== 'HEAD'),
        },
      };
    });
}

/** What one commit changed. */
export async function gitShow(cwd: string, hash: string): Promise<GitText> {
  if (!/^[0-9a-f]{7,40}$/.test(hash)) return { text: 'Not a commit.', truncated: false };
  try {
    return capped(await git(cwd, ['show', '--format=%an, %ad%n%n%B', '--date=format:%d.%m.%Y %H:%M', '--stat=120', '--patch', hash], 30000));
  } catch (e) {
    return { text: `Could not read the commit:\n${String((e as Error).message)}`, truncated: false };
  }
}

/**
 * A worktree beside the repository, in `<parent>/<repo>-worktrees/<name>`, so the repository's own
 * folder stays clean. An existing branch is checked out; a new one starts from the repository's HEAD.
 */
export async function createWorktree(repo: string, name: string, branch: string): Promise<string> {
  const target = path.join(path.dirname(repo), `${path.basename(repo)}-worktrees`, name);
  if (fs.existsSync(target)) throw new Error(`${target} already exists.`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const exists = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    .then(() => true)
    .catch(() => false);
  const args = exists ? ['worktree', 'add', target, branch] : ['worktree', 'add', '-b', branch, target];
  await git(repo, args, 600000);
  return target;
}
