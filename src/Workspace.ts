import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { Agent, type ChatEvent } from './Agent.js';
import { changedFiles, type ChangedFile } from './DiffService.js';
import { GitRefWatcher } from './GitRefWatcher.js';
import { git } from './git.js';
import { githubToken, getPR } from './github.js';
import { PlanStore, PlanWatcher, type Plan } from './Plandoc.js';
import { CriteriaStore, CRITERIA, type CriteriaState } from './ReviewCriteria.js';
import { prReviewPrompt, selfPrompt } from './reviewPrompt.js';
import { selfPlan } from './selfPlan.js';
import { barePath, wsPaths, PROJECT_ROOT, REPOS_DIR, WORKSPACES_DIR } from './paths.js';

export interface WorkspaceMeta {
  id: string; name: string; kind: 'pr' | 'self'; cwd: string; base: string;
  repo?: string; number?: number; title?: string; baseRef?: string; url?: string;
  sessionId?: string; state: 'preparing' | 'ready' | 'error'; error?: string; started?: boolean;
}
export interface Snapshot { meta: WorkspaceMeta; plan: Plan; criteria: CriteriaState; files: ChangedFile[]; chat: ChatEvent[]; busy: boolean }

export class Workspace extends EventEmitter {
  readonly plan: PlanStore; readonly criteria: CriteriaStore;
  files: ChangedFile[] = []; chat: ChatEvent[] = [];
  private agent?: Agent; private pw?: PlanWatcher; private gw?: GitRefWatcher;
  private saveT?: NodeJS.Timeout;

  constructor(public meta: WorkspaceMeta) {
    super();
    const p = wsPaths(meta.id);
    this.plan = new PlanStore(p.plan);
    this.criteria = new CriteriaStore(p.criteria);
    try { this.chat = JSON.parse(fs.readFileSync(p.chat, 'utf8')); } catch { /* new */ }
  }

  snapshot(): Snapshot {
    return { meta: this.meta, plan: this.plan.read(), criteria: this.criteria.read(), files: this.files, chat: this.chat, busy: !!this.agent?.busy };
  }

  saveMeta() { fs.writeFileSync(wsPaths(this.meta.id).meta, JSON.stringify(this.meta, null, 2)); }

  async refreshFiles() {
    if (this.meta.state !== 'ready') return;
    this.files = await changedFiles(this.meta.cwd, this.meta.base);
    this.emit('files', this.files);
  }

  /** Start watchers; for PR workspaces that were never started, kick off the review. */
  async open() {
    if (this.meta.state !== 'ready' || this.pw) return;
    this.pw = new PlanWatcher(this.plan);
    this.pw.on('change', (plan) => this.emit('plan', plan));
    this.pw.start();
    this.gw = new GitRefWatcher(this.meta.cwd);
    this.gw.on('change', () => this.refreshFiles());
    await this.gw.start();
    await this.refreshFiles();
  }

  private getAgent(): Agent {
    if (this.agent) return this.agent;
    const m = this.meta, self = m.kind === 'self';
    const a = new Agent({
      cwd: m.cwd, plan: this.plan, criteria: this.criteria, readOnly: !self, sessionId: m.sessionId,
      systemPrompt: self ? selfPrompt : prReviewPrompt({ repo: m.repo!, number: m.number!, title: m.title!, baseRef: m.baseRef! }),
    });
    a.on('event', (e: ChatEvent) => { this.chat.push(e); this.emit('chat', e); this.scheduleSave(); });
    a.on('criteria', (c) => this.emit('criteria', c));
    a.on('status', (s) => this.emit('status', s));
    a.on('session', (id) => { m.sessionId = id; this.saveMeta(); });
    return (this.agent = a);
  }

  private scheduleSave() {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => fs.writeFileSync(wsPaths(this.meta.id).chat, JSON.stringify(this.chat.slice(-500))), 300);
  }

  async chatSend(text: string) {
    const a = this.getAgent();
    if (a.busy) throw new Error('Agent is busy');
    const e: ChatEvent = { kind: 'user', text };
    this.chat.push(e); this.emit('chat', e);
    void a.send(text);
  }

  /** First message of a PR review. */
  async startReview() {
    if (this.meta.started) return;
    this.meta.started = true; this.saveMeta();
    await this.chatSend(`Review this pull request. Base commit (merge-base): ${this.meta.base}. Build the diagram, fill in every checklist criterion, then summarise.`);
  }

  abort() { this.agent?.stop(); }

  async close() {
    this.agent?.stop(); this.pw?.close(); this.gw?.close();
    clearTimeout(this.saveT);
    try { fs.writeFileSync(wsPaths(this.meta.id).chat, JSON.stringify(this.chat.slice(-500))); } catch { /* ignore */ }
  }
}

export interface Config { repos: string[] }

export class WorkspaceRegistry extends EventEmitter {
  workspaces = new Map<string, Workspace>();
  config: Config = { repos: [] };

  async ensureBaseDir() {
    fs.mkdirSync(REPOS_DIR, { recursive: true });
    fs.mkdirSync(WORKSPACES_DIR, { recursive: true });
    const { CONFIG_FILE } = await import('./paths.js');
    try { this.config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* first run */ }
    for (const id of fs.readdirSync(WORKSPACES_DIR)) {
      try {
        const meta: WorkspaceMeta = JSON.parse(fs.readFileSync(wsPaths(id).meta, 'utf8'));
        if (meta.state === 'preparing') { meta.state = 'error'; meta.error = 'Interrupted during preparation'; }
        this.add(new Workspace(meta));
      } catch { /* skip junk */ }
    }
    if (!this.workspaces.has('self')) {
      const p = wsPaths('self'); fs.mkdirSync(p.dir, { recursive: true });
      const w = new Workspace({ id: 'self', name: 'Build Review Assistant app', kind: 'self', cwd: PROJECT_ROOT, base: 'HEAD', state: 'ready' });
      w.saveMeta(); w.plan.write(selfPlan);
      this.add(w);
    }
    for (const w of this.workspaces.values()) await w.open();
  }

  async saveConfig() {
    const { CONFIG_FILE } = await import('./paths.js');
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(this.config, null, 2));
  }

  private add(w: Workspace) {
    this.workspaces.set(w.meta.id, w);
    const fwd = (type: string) => (data: unknown) => this.emit('event', { type, id: w.meta.id, data });
    w.on('plan', fwd('plan')); w.on('criteria', fwd('criteria')); w.on('files', fwd('files'));
    w.on('chat', fwd('chat')); w.on('status', fwd('status'));
  }

  list() { return [...this.workspaces.values()].map((w) => w.meta); }

  get(id: string) {
    const w = this.workspaces.get(id);
    if (!w) throw new Error(`No such workspace ${id}`);
    return w;
  }

  /** Clone (cached bare repo), fetch the PR head, add a detached worktree, start the review. */
  async startPR(repo: string, number: number): Promise<Workspace> {
    const id = `${repo.replace('/', '__')}__${number}`;
    const existing = this.workspaces.get(id);
    if (existing) return existing;
    const pr = await getPR(repo, number);
    const p = wsPaths(id); fs.mkdirSync(p.dir, { recursive: true });
    const w = new Workspace({
      id, name: `${repo}#${number}: ${pr.title}`, kind: 'pr', cwd: p.checkout, base: '', repo, number,
      title: pr.title, baseRef: pr.baseRef, url: pr.url, state: 'preparing',
    });
    w.saveMeta(); this.add(w); this.emit('event', { type: 'workspaces' });
    void (async () => {
      try {
        const bare = barePath(repo), tok = githubToken();
        const url = `https://github.com/${repo}.git`;
        if (!fs.existsSync(bare)) await git(['clone', '--bare', '--filter=blob:none', url, bare], undefined, tok);
        await git(['fetch', 'origin', `+pull/${number}/head:refs/pr/${number}`, `+refs/heads/${pr.baseRef}:refs/base/${id}`], bare, tok);
        await git(['worktree', 'add', '--detach', p.checkout, `refs/pr/${number}`], bare);
        w.meta.base = (await git(['merge-base', `refs/base/${id}`, 'HEAD'], p.checkout)).trim();
        w.meta.state = 'ready'; w.saveMeta();
        await w.open();
        this.emit('event', { type: 'workspaces' });
        await w.startReview();
      } catch (e: any) {
        w.meta.state = 'error'; w.meta.error = e.message; w.saveMeta();
        this.emit('event', { type: 'workspaces' });
      }
    })();
    return w;
  }

  async remove(id: string) {
    if (id === 'self') throw new Error('The self workspace cannot be removed');
    const w = this.get(id);
    await w.close();
    if (w.meta.repo) await git(['worktree', 'remove', '--force', w.meta.cwd], barePath(w.meta.repo)).catch(() => undefined);
    fs.rmSync(wsPaths(id).dir, { recursive: true, force: true });
    this.workspaces.delete(id);
    this.emit('event', { type: 'workspaces' });
  }

  async closeAll() { await Promise.all([...this.workspaces.values()].map((w) => w.close())); }
}

export { CRITERIA };
