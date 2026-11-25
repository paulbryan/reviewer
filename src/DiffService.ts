import { git } from './git.js';

export type FileStatus = 'M' | 'A' | 'D' | 'U';
export interface ChangedFile { path: string; status: FileStatus }

/** Changed files in `cwd` relative to `base` (a commit-ish): committed + uncommitted + untracked. */
export async function changedFiles(cwd: string, base: string): Promise<ChangedFile[]> {
  const out = new Map<string, FileStatus>();
  const tracked = await git(['diff', '--name-status', '--no-renames', base], cwd).catch(() => '');
  for (const line of tracked.split('\n')) {
    const [s, ...rest] = line.split('\t');
    const p = rest.join('\t');
    if (!p) continue;
    out.set(p, s[0] === 'A' ? 'A' : s[0] === 'D' ? 'D' : 'M');
  }
  const untracked = await git(['ls-files', '--others', '--exclude-standard'], cwd).catch(() => '');
  for (const p of untracked.split('\n')) if (p) out.set(p, 'U');
  return [...out].map(([path, status]) => ({ path, status })).sort((a, b) => a.path.localeCompare(b.path));
}

export async function fileDiff(cwd: string, base: string, file: string): Promise<string> {
  return git(['diff', base, '--', file], cwd).catch(() => '');
}
