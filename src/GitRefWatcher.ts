import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { git } from './git.js';

/** Emits 'change' (debounced) when the worktree, HEAD or index changes, so file chips stay live. */
export class GitRefWatcher extends EventEmitter {
  private ws: fs.FSWatcher[] = []; private t?: NodeJS.Timeout;
  constructor(private cwd: string) { super(); }
  async start() {
    const fire = () => { clearTimeout(this.t); this.t = setTimeout(() => this.emit('change'), 400); };
    const ignore = /(^|[\\/])(node_modules|\.git|dist)([\\/]|$)/;
    try { this.ws.push(fs.watch(this.cwd, { recursive: true }, (_e, f) => { if (!f || !ignore.test(f)) fire(); })); } catch { /* unsupported */ }
    try {
      const gd = path.resolve(this.cwd, (await git(['rev-parse', '--git-dir'], this.cwd)).trim());
      this.ws.push(fs.watch(gd, (_e, f) => { if (f === 'HEAD' || f === 'index') fire(); }));
    } catch { /* not a repo */ }
  }
  close() { clearTimeout(this.t); this.ws.forEach((w) => w.close()); this.ws = []; }
}
