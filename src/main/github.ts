import { execFile } from 'node:child_process';
import type { BuildState, WorkPr } from '../shared/types';
import { childEnv } from './terminals';

/**
 * Pull requests from GitHub through the `gh` CLI: the user's open ones and those waiting for
 * their review. No token is stored in Wranglr: `gh` uses its own login (`gh auth login`).
 * `RP_GH_BIN` points at another `gh` (the end-to-end test uses a fake one).
 */

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/;
/** At most this many pull requests per list get their details (one `gh pr view` each). */
const LIMIT = 25;

function gh(args: string[]): Promise<string> {
  const bin = process.env.RP_GH_BIN || 'gh';
  return new Promise((resolve, reject) => {
    execFile(bin, args, { windowsHide: true, env: childEnv(), timeout: 20_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') reject(new Error('the GitHub CLI (gh) is not installed; get it from cli.github.com'));
        else if (/auth login|not logged/i.test(stderr)) reject(new Error('gh is not logged in: run `gh auth login` in a terminal'));
        else reject(new Error((stderr || err.message).trim().split('\n')[0]));
        return;
      }
      resolve(stdout);
    });
  });
}

interface SearchHit {
  number: number;
  title: string;
  url: string;
  updatedAt: string;
  repository: { nameWithOwner: string };
  author?: { login: string };
}

interface CheckItem {
  status?: string;
  conclusion?: string;
  state?: string;
}

interface PrDetails {
  headRefName: string;
  reviewDecision: string;
  mergeable: string;
  author?: { login: string; name?: string };
  latestReviews?: { author?: { login: string }; state: string }[];
  reviewRequests?: { login?: string; name?: string; slug?: string }[];
  statusCheckRollup?: CheckItem[];
}

/** The state of the checks on the PR's last commit, as the PR lists show it. */
export function buildState(checks: CheckItem[] = []): BuildState {
  if (!checks.length) return 'none';
  const failed = checks.some((c) => ['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(c.conclusion ?? '') || ['FAILURE', 'ERROR'].includes(c.state ?? ''));
  if (failed) return 'failed';
  const running = checks.some((c) => (c.status && c.status !== 'COMPLETED') || ['PENDING', 'EXPECTED'].includes(c.state ?? ''));
  return running ? 'running' : 'ok';
}

export function toWorkPr(hit: SearchHit, d: PrDetails, me: string): WorkPr {
  const reviews = d.latestReviews ?? [];
  const people = new Set<string>([...reviews.map((r) => r.author?.login ?? ''), ...(d.reviewRequests ?? []).map((r) => r.login ?? r.slug ?? r.name ?? '')].filter(Boolean));
  const mine = reviews.find((r) => r.author?.login === me);
  return {
    id: hit.number,
    repo: hit.repository.nameWithOwner,
    title: hit.title,
    url: hit.url,
    branch: d.headRefName,
    ticket: KEY_RE.exec(d.headRefName)?.[1] ?? KEY_RE.exec(hit.title)?.[1] ?? '',
    author: d.author?.name || d.author?.login || hit.author?.login || '',
    approvals: reviews.filter((r) => r.state === 'APPROVED').length,
    reviewers: people.size,
    needsWork: d.reviewDecision === 'CHANGES_REQUESTED',
    openTasks: 0,
    conflicted: d.mergeable === 'CONFLICTING',
    build: buildState(d.statusCheckRollup),
    myStatus: !mine ? 'unapproved' : mine.state === 'APPROVED' ? 'approved' : mine.state === 'CHANGES_REQUESTED' ? 'needs-work' : 'unapproved',
    updated: hit.updatedAt,
  };
}

const SEARCH_FIELDS = 'number,title,url,updatedAt,repository,author';
const DETAIL_FIELDS = 'headRefName,reviewDecision,mergeable,author,latestReviews,reviewRequests,statusCheckRollup';

export async function loadGithubPrs(): Promise<{ mine: WorkPr[]; review: WorkPr[] }> {
  const [me, mineRaw, reviewRaw] = await Promise.all([
    gh(['api', 'user', '--jq', '.login']).then((s) => s.trim()),
    gh(['search', 'prs', '--author=@me', '--state=open', '--json', SEARCH_FIELDS, '--limit', String(LIMIT)]),
    gh(['search', 'prs', '--review-requested=@me', '--state=open', '--json', SEARCH_FIELDS, '--limit', String(LIMIT)]),
  ]);
  const detail = async (hit: SearchHit): Promise<WorkPr> => {
    let d: PrDetails = { headRefName: '', reviewDecision: '', mergeable: '' };
    try {
      d = JSON.parse(await gh(['pr', 'view', hit.url, '--json', DETAIL_FIELDS])) as PrDetails;
    } catch {
      // the list entry alone is still worth showing
    }
    return toWorkPr(hit, d, me);
  };
  const mine = JSON.parse(mineRaw || '[]') as SearchHit[];
  const review = JSON.parse(reviewRaw || '[]') as SearchHit[];
  return { mine: await Promise.all(mine.map(detail)), review: await Promise.all(review.map(detail)) };
}
