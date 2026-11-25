import { execFileSync } from 'node:child_process';

export interface PullRequest {
  number: number; title: string; author: string; repo: string;
  headSha: string; baseRef: string; url: string; draft: boolean; updatedAt: string;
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

async function gh(path: string): Promise<any> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'review-assistant' };
  const t = githubToken();
  if (t) headers.Authorization = `Bearer ${t}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const toPR = (repo: string, p: any): PullRequest => ({
  number: p.number, title: p.title, author: p.user?.login ?? '?', repo,
  headSha: p.head.sha, baseRef: p.base.ref, url: p.html_url, draft: !!p.draft, updatedAt: p.updated_at,
});

export const validRepo = (r: string) => /^[\w.-]+\/[\w.-]+$/.test(r);

export async function listOpenPRs(repo: string): Promise<PullRequest[]> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  return (await gh(`/repos/${repo}/pulls?state=open&per_page=50`)).map((p: any) => toPR(repo, p));
}
export async function getPR(repo: string, n: number): Promise<PullRequest> {
  if (!validRepo(repo)) throw new Error('Repo must look like owner/name');
  return toPR(repo, await gh(`/repos/${repo}/pulls/${n}`));
}
