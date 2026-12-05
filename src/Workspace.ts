import { actionsPrompt } from './actionsLib.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Agent, type ChatEvent } from './Agent.js';
import { changedFiles, fileDiff, type ChangedFile } from './DiffService.js';
import { GitRefWatcher } from './GitRefWatcher.js';
import { git } from './git.js';
import { defaultBranch, githubToken, getPR, mergePullRequest, openPullRequest, toRepo, validRepo } from './github.js';
import { PlanStore, PlanWatcher, type Plan } from './Plandoc.js';
import { CriteriaStore, CRITERIA, type CriteriaState } from './ReviewCriteria.js';
import { prReviewPrompt, selfPrompt, workspacePrompt } from './reviewPrompt.js';
import { selfPlan } from './selfPlan.js';
import { barePath, wsPaths, PROJECT_ROOT, REPOS_DIR, WORKSPACES_DIR } from './paths.js';

export interface WorkspaceMeta {
  id: string; name: string; kind: 'pr' | 'self' | 'custom'; cwd: string; base: string;
  repo?: string; number?: number; title?: string; baseRef?: string; url?: string;
  sessionId?: string; createdAt?: number; state: 'preparing' | 'ready' | 'error'; error?: string; started?: boolean;
  prBranch?: string; merged?: boolean;
  /** Folder that isn't a repo itself: its top-level git repos (e.g. web-app, mobile-app), each with its own base and PR. */
  subRepos?: Record<string, { base: string; prBranch?: string; url?: string }>;
}
export interface Snapshot { meta: WorkspaceMeta; plan: Plan; criteria: CriteriaState; files: ChangedFile[]; chat: ChatEvent[]; busy: boolean }

export class Workspace extends EventEmitter {
  readonly plan: PlanStore; readonly criteria: CriteriaStore;
  files: ChangedFile[] = []; chat: ChatEvent[] = [];
  private agent?: Agent; private pw?: PlanWatcher; private gw?: GitRefWatcher;
  private saveT?: NodeJS.Timeout;
  /** Clone-form token: memory only, never written to meta. */
  token?: string;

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
    const subs = this.meta.subRepos;
    this.files = !subs ? await changedFiles(this.meta.cwd, this.meta.base)
      : (await Promise.all(Object.entries(subs).map(async ([dir, s]) =>
        (await changedFiles(path.join(this.meta.cwd, dir), s.base)).map((f) => ({ ...f, path: `${dir}/${f.path}` }))))).flat().sort((a, b) => a.path.localeCompare(b.path));
    this.emit('files', this.files);
  }

  /** Diff of one changed file, run inside the nested repo it belongs to. */
  diff(file: string) {
    const status = this.files.find((f) => f.path === file)?.status, m = this.meta;
    const dir = m.subRepos && Object.keys(m.subRepos).find((d) => file.startsWith(`${d}/`));
    return dir ? fileDiff(path.join(m.cwd, dir), m.subRepos![dir].base, file.slice(dir.length + 1), status) : fileDiff(m.cwd, m.base, file, status);
  }

  /** Codebase folders that aren't a git repo: record their top-level repos and each one's starting commit. */
  private async detectSubRepos() {
    const m = this.meta;
    if (m.kind !== 'custom' || await git(['rev-parse', '--show-toplevel'], m.cwd).then(() => true, () => false)) return;
    const dirs = fs.readdirSync(m.cwd, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules' && fs.existsSync(path.join(m.cwd, d.name, '.git')))
      .map((d) => d.name);
    if (!dirs.length) return;
    const subs = m.subRepos ?? {};
    for (const d of dirs) subs[d] ??= { base: (await git(['rev-parse', 'HEAD'], path.join(m.cwd, d)).catch(() => '')).trim() || 'HEAD' };
    m.subRepos = subs; this.saveMeta();
  }

  /** Start watchers; for PR workspaces that were never started, kick off the review. */
  async open() {
    if (this.meta.state !== 'ready' || this.pw) return;
    await this.detectSubRepos();
    this.pw = new PlanWatcher(this.plan);
    this.pw.on('change', (plan) => this.emit('plan', plan));
    this.pw.start();
    this.gw = new GitRefWatcher(this.meta.cwd, Object.keys(this.meta.subRepos ?? {}));
    this.gw.on('change', () => this.refreshFiles());
    await this.gw.start();
    await this.refreshFiles();
  }

  private getAgent(): Agent {
    if (this.agent) return this.agent;
    const m = this.meta, pr = m.kind === 'pr';
    const a = new Agent({
      cwd: m.cwd, plan: this.plan, criteria: this.criteria, readOnly: pr, sessionId: m.sessionId,
      systemPrompt: (m.kind === 'self' ? selfPrompt : m.kind === 'custom' ? workspacePrompt(m.name, m.subRepos
        ? Object.entries(m.subRepos).map(([d, s]) => `${d}/ at ${s.base}`).join(', ') + ' (nested repos; diff each against its own base)'
        : m.base) : prReviewPrompt({ repo: m.repo!, number: m.number!, title: m.title!, baseRef: m.baseRef! })) + '\n\n' + actionsPrompt,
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

  /** First message: review a PR, or map an existing codebase. */
  async startReview() {
    if (this.meta.started) return;
    this.meta.started = true; this.saveMeta();
    await this.chatSend(this.meta.kind === 'pr'
      ? `Review this pull request. Base commit (merge-base): ${this.meta.base}. Build the diagram, fill in every checklist criterion, then summarise.`
      : 'Map this codebase: read the code, build the diagram of its main concepts grouped under top-level areas, all with state "existing", then summarise.');
  }

  /** First call: branch, commit everything, push, open a PR. Later calls: commit + push to that branch. */
  async createPR(title: string, body = '', subRepo?: string) {
    const m = this.meta;
    if (m.kind !== 'custom' || m.state !== 'ready') throw new Error('Only ready codebase workspaces can open PRs');
    if (this.busy) throw new Error('Wait for the agent to finish');
    // Multi-repo folders: work in the chosen nested repo and keep its PR state there instead of on the workspace.
    if (m.subRepos && !(subRepo && m.subRepos[subRepo])) throw new Error(`Choose a repo: ${Object.keys(m.subRepos).join(', ')}`);
    const t = m.subRepos ? m.subRepos[subRepo!] : m, cwd = m.subRepos ? path.join(m.cwd, subRepo!) : m.cwd;
    const repo = (!m.subRepos && m.repo) || toRepo((await git(['remote', 'get-url', 'origin'], cwd).catch(() => '')).trim());
    if (!validRepo(repo)) throw new Error(`${subRepo ?? 'This workspace'} has no GitHub origin remote`);
    const tok = this.token || githubToken();
    const dirty = (await git(['status', '--porcelain'], cwd)).trim() !== '';
    if (!t.url && !title) throw new Error('Give the PR a title');
    if (!t.prBranch) {
      if (!dirty) throw new Error('No changes to put in a PR');
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'change';
      const branch = `review-assistant/${slug}-${Date.now().toString(36)}`;
      await git(['checkout', '-q', '-b', branch], cwd);
      await git(['add', '-A'], cwd);
      await git(['commit', '-q', '-m', title], cwd);
      t.prBranch = branch; this.saveMeta();
    } else {
      if ((await git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)).trim() !== t.prBranch) throw new Error(`Check out ${t.prBranch} first`);
      if (dirty) { await git(['add', '-A'], cwd); await git(['commit', '-q', '-m', title || 'Update from Review Assistant'], cwd); }
    }
    await git(['push', '-q', 'origin', t.prBranch!], cwd, tok);
    // Retries after a failed push or PR call land here too, so the PR is always opened once.
    if (!t.url) {
      const base = (!m.subRepos && m.baseRef) || await defaultBranch(repo, tok);
      t.url = await openPullRequest(repo, { title, body, head: t.prBranch!, base }, tok); this.saveMeta();
    }
    return t.url;
  }

  /** Merge the reviewed PR, guarded by the reviewed commit so newer pushes are never merged unseen. */
  async mergePR(method: string) {
    const m = this.meta;
    if (m.kind !== 'pr' || m.state !== 'ready') throw new Error('Only ready PR reviews can be merged');
    if (m.merged) throw new Error('This PR is already merged');
    if (this.busy) throw new Error('Wait for the agent to finish');
    const sha = (await git(['rev-parse', 'HEAD'], m.cwd)).trim();
    await mergePullRequest(m.repo!, m.number!, method, sha);
    m.merged = true; this.saveMeta();
  }

  answer(qid: string, answers: Record<string, string>) { this.agent?.answer(qid, answers); }

  get busy() { return !!this.agent?.busy; }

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
        meta.createdAt ??= fs.statSync(wsPaths(id).meta).mtimeMs;
        if (meta.state === 'preparing') { meta.state = 'error'; meta.error = 'Interrupted during preparation'; }
        this.add(new Workspace(meta));
      } catch { /* skip junk */ }
    }
    if (!this.workspaces.has('self')) {
      const p = wsPaths('self'); fs.mkdirSync(p.dir, { recursive: true });
      const w = new Workspace({ id: 'self', name: 'Build Review Assistant app', kind: 'self', cwd: PROJECT_ROOT, base: 'HEAD', state: 'ready', createdAt: Date.now() });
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
    w.on('status', () => this.emit('event', { type: 'workspaces' })); // refresh running/idle dots
  }

  list() { return [...this.workspaces.values()].map((w) => ({ ...w.meta, busy: w.busy })); }

  get(id: string) {
    const w = this.workspaces.get(id);
    if (!w) throw new Error(`No such workspace ${id}`);
    return w;
  }

  /** A workspace made from just a name: its own git-initialised scratch folder, or an existing folder you point at. */
  async createCustom(name: string, folder?: string): Promise<Workspace> {
    name = name.trim().slice(0, 80);
    if (!name) throw new Error('Give the workspace a name');
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'workspace';
    const id = `ws-${slug}-${Date.now().toString(36)}`;
    const p = wsPaths(id);
    let cwd = p.checkout;
    const f = folder?.trim();
    if (f) {
      cwd = path.resolve(f.startsWith('~') ? path.join(os.homedir(), f.slice(1)) : f);
      if (!path.isAbsolute(f) && !f.startsWith('~')) throw new Error('Folder must be an absolute path');
      if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error(`Not a directory: ${cwd}`);
    } else {
      fs.mkdirSync(cwd, { recursive: true });
      await git(['init', '-q'], cwd);
    }
    fs.mkdirSync(p.dir, { recursive: true });
    // Pin the diff base to the starting commit so later commits (e.g. Create PR) stay in the diff.
    const base = f ? (await git(['rev-parse', 'HEAD'], cwd).catch(() => '')).trim() || 'HEAD' : 'HEAD';
    const w = new Workspace({ id, name, kind: 'custom', cwd, base, state: 'ready', createdAt: Date.now() });
    w.saveMeta(); this.add(w);
    await w.open();
    this.emit('event', { type: 'workspaces' });
    if (f) await w.startReview();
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
      title: pr.title, baseRef: pr.baseRef, url: pr.url, state: 'preparing', createdAt: Date.now(),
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

  /** Clone (cached bare repo), add a detached worktree on the default or named branch, as a codebase workspace. */
  async startRepo(repo: string, branch?: string, token?: string): Promise<Workspace> {
    const id = `repo-${repo.replace('/', '__')}__${branch ? branch.replace(/[^\w.-]+/g, '-') : 'default'}`;
    const existing = this.workspaces.get(id);
    if (existing) return existing;
    const p = wsPaths(id); fs.mkdirSync(p.dir, { recursive: true });
    const w = new Workspace({ id, name: repo,kind: 'custom', cwd: p.checkout, base: 'HEAD', repo, baseRef: branch, state: 'preparing', createdAt: Date.now() });
    w.token = token;
    w.saveMeta(); this.add(w); this.emit('event', { type: 'workspaces' });
    void (async () => {
      try {
        const bare = barePath(repo), tok = token || githubToken();
        const url = `https://github.com/${repo}.git`;
        if (!fs.existsSync(bare)) await git(['clone', '--bare', '--filter=blob:none', url, bare], undefined, tok);
        await git(['fetch', 'origin', `+${branch ? `refs/heads/${branch}` : 'HEAD'}:refs/ws/${id}`], bare, tok);
        await git(['worktree', 'add', '--detach', p.checkout, `refs/ws/${id}`], bare);
        w.meta.base = (await git(['rev-parse', 'HEAD'], p.checkout)).trim();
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
