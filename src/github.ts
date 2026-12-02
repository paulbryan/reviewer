import { execFileSync } from 'node:child_process';

export interface PullRequest {
  number: number; title: string; author: string; repo: string;
  headSha: string; baseRef: string; url: string; draft: boolean; updatedAt: string; state: 'open' | 'closed' | 'merged';
}

let ghCliToken: string | null | undefined;
/** GITHUB_TOKEN / GH_TOKEN, else whatever `gh auth token` returns (cached; null if gh is missing or logged out). */
export function githubToken(): string | undefined {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env) return env;
  if (ghCliToken === undefined) {
    try { ghCliToken = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; }
    catch { ghCliToken = null; }
  }
  return ghCliToken ?? undefined;
}

async function gh(path: string, o: { token?: string; method?: string; body?: unknown } = {}): Promise<any> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'review-assistant' };
  const t = o.token || githubToken();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (o.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`https://api.github.com${path}`, { method: o.method ?? 'GET', headers, body: o.body ? JSON.stringify(o.body) : undefined });
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const toPR = (repo: string, p: any): PullRequest => ({
  number: p.number, title: p.title, author: p.user?.login ?? '?', repo,
  headSha: p.head.sha, baseRef: p.base.ref, url: p.html_url, draft: !!p.draft, updatedAt: p.updated_at,
  state: p.merged_at ? 'merged' : p.state === 'closed' ? 'closed' : 'open',
});

export const validRepo = (r: string) => /^[\w.-]+\/[\w.-]+$/.test(r);
/** Pasted GitHub URL (https, git@, .git, /pull/…, /tree/…) or owner/repo → owner/repo. */
export const toRepo = (s: string) => s.trim().replace(/^(https?:\/\/)?(www\.)?github\.com[/:]|^git@github\.com:/i, '').split(/[?#]/)[0].split('/').slice(0, 2).join('/').replace(/\.git$/, '');

export async function listOpenPRs(repo: string): Promise<PullRequest[]> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  return (await gh(`/repos/${repo}/pulls?state=open&per_page=50`)).map((p: any) => toPR(repo, p));
}
export async function getPR(repo: string, n: number): Promise<PullRequest> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  return toPR(repo, await gh(`/repos/${repo}/pulls/${n}`));
}
export async function defaultBranch(repo: string, token?: string): Promise<string> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  return (await gh(`/repos/${repo}`, { token })).default_branch;
}
/** Merge methods the repo allows (GitHub only reports these to users with push access; fall back to all three). */
export async function mergeMethods(repo: string): Promise<string[]> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  const r = await gh(`/repos/${repo}`);
  const allowed = [r.allow_merge_commit && 'merge', r.allow_squash_merge && 'squash', r.allow_rebase_merge && 'rebase'].filter(Boolean) as string[];
  return allowed.length ? allowed : ['merge', 'squash', 'rebase'];
}
/** Merge a PR, but only if its head is still `sha` (GitHub returns 409 otherwise). */
export async function mergePullRequest(repo: string, n: number, method: string, sha: string): Promise<void> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  await gh(`/repos/${repo}/pulls/${n}/merge`, { method: 'PUT', body: { merge_method: method, sha } });
}
export async function openPullRequest(repo: string, pr: { title: string; body: string; head: string; base: string }, token?: string): Promise<string> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  return (await gh(`/repos/${repo}/pulls`, { token, method: 'POST', body: pr })).html_url;
}
