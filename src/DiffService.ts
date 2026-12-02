import fs from 'node:fs';
import path from 'node:path';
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

const MAX = 400_000;

/** Unified diff text for one file (untracked files are shown as all-added). Path must stay inside cwd. */
export async function fileDiff(cwd: string, base: string, file: string, status?: FileStatus): Promise<string> {
  const abs = path.resolve(cwd, file);
  if (!abs.startsWith(path.resolve(cwd) + path.sep) || !status) return '';
  if (status === 'U') {
    const buf = fs.readFileSync(abs).subarray(0, MAX);
    if (buf.includes(0)) return 'Binary files differ';
    const lines = buf.toString('utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    return `@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => '+' + l).join('\n');
  }
  return (await git(['diff', '--no-ext-diff', '--no-color', base, '--', file], cwd).catch(() => '')).slice(0, MAX);
}
