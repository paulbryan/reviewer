import type http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { getPR, listOpenPRs, mergeMethods, mergePullRequest, toRepo, validRepo } from './github.js';
import { CRITERIA, type WorkspaceRegistry } from './Workspace.js';
import { layoutPlan } from './layout.js';

/** Websocket protocol: pushes registry events to every client and dispatches client messages to the registry. */
export function attachWebSocket(server: http.Server, reg: WorkspaceRegistry) {
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const host = (req.headers.origin ?? '').replace(/^https?:\/\//, '');
    // Localhost only: block cross-site websocket hijacking.
    if (req.url !== '/ws' || (host && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });

  const send = (ws: WebSocket, m: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
  const broadcast = (m: unknown) => wss.clients.forEach((c) => send(c, m));
  const sendState = (ws: WebSocket) => send(ws, { type: 'state', repos: reg.config.repos, workspaces: reg.list(), criteria: CRITERIA });
  reg.on('event', async (e) => {
    if (e.type === 'workspaces') return wss.clients.forEach(sendState);
    broadcast(e.type === 'plan' ? { ...e, placed: await layoutPlan(e.data).catch(() => []) } : e);
  });

  /** A merge target: a PR workspace by id, or a PR by repo + number (using its review workspace if there is one). */
  const mergeTarget = (m: any) => {
    if (m.id) { const w = reg.get(m.id); return { repo: w.meta.repo ?? '', number: w.meta.number ?? 0, w }; }
    const repo = toRepo(String(m.repo ?? '')), number = Number(m.number);
    if (!validRepo(repo) || !Number.isInteger(number) || number <= 0) throw new Error('Not a valid GitHub PR');
    const w = reg.workspaces.get(`${repo.replace('/', '__')}__${number}`);
    return { repo, number, w: w?.meta.kind === 'pr' ? w : undefined };
  };

  wss.on('connection', (ws) => {
    sendState(ws);
    ws.on('message', async (raw) => {
      let m: any;
      try { m = JSON.parse(String(raw)); } catch { return; }
      try {
        switch (m.type) {
          case 'addRepo': {
            const repo = toRepo(String(m.repo ?? ''));
            if (!validRepo(repo)) throw new Error('Repo must look like owner/name or a GitHub URL');
            if (!reg.config.repos.includes(repo)) { reg.config.repos.push(repo); await reg.saveConfig(); }
            wss.clients.forEach(sendState); send(ws, { type: 'repoAdded', repo }); break;
          }
          case 'removeRepo':
            reg.config.repos = reg.config.repos.filter((r) => r !== m.repo); await reg.saveConfig();
            wss.clients.forEach(sendState); break;
          case 'listPRs': send(ws, { type: 'prs', repo: m.repo, prs: await listOpenPRs(m.repo) }); break;
          case 'startReview': { const w = await reg.startPR(m.repo, Number(m.number)); send(ws, { type: 'started', id: w.meta.id }); break; }
          case 'createWorkspace': { const w = await reg.createCustom(String(m.name ?? ''), m.folder ? String(m.folder) : undefined); send(ws, { type: 'started', id: w.meta.id }); break; }
          case 'cloneRepo': {
            const repo = toRepo(String(m.repo ?? '')), branch = String(m.branch ?? '').trim() || undefined;
            if (!validRepo(repo)) throw new Error('Repo must look like owner/name or a GitHub URL');
            if (branch && !/^(?!-)(?!.*\.\.)[\w./-]+$/.test(branch)) throw new Error('Invalid branch name');
            const w = await reg.startRepo(repo, branch, m.token ? String(m.token).trim() : undefined); send(ws, { type: 'started', id: w.meta.id }); break;
          }
          case 'prStatus': {
            // Real open/closed/merged state for PR links shown in the UI (max 20 per request; unknown ones are skipped).
            const prs = (Array.isArray(m.prs) ? m.prs : []).slice(0, 20).map((p: any) => ({ repo: toRepo(String(p?.repo ?? '')), number: Number(p?.number) }))
              .filter((p: { repo: string; number: number }) => validRepo(p.repo) && Number.isInteger(p.number) && p.number > 0);
            const states = await Promise.all(prs.map((p: { repo: string; number: number }) => getPR(p.repo, p.number).then((r) => [`${p.repo}#${p.number}`, r.state] as const, () => undefined)));
            send(ws, { type: 'prStatus', states: Object.fromEntries(states.filter(Boolean) as [string, string][]) }); break;
          }
          case 'mergeMethods': {
            const t = mergeTarget(m), c = t.w?.criteria.read();
            send(ws, {
              type: 'mergeMethods', key: m.key, repo: t.repo, number: t.number, baseRef: t.w?.meta.baseRef, reviewed: !!t.w,
              noes: c ? CRITERIA.filter((x) => c[x.id]?.verdict === 'no').map((x) => x.label) : [],
              pending: c ? CRITERIA.filter((x) => (c[x.id]?.verdict ?? 'pending') === 'pending').length : 0,
              methods: await mergeMethods(t.repo),
            });
            break;
          }
          case 'mergePR': {
            if (!['merge', 'squash', 'rebase'].includes(m.method)) throw new Error('Unknown merge method');
            const t = mergeTarget(m);
            // Reviewed PRs merge the reviewed commit; unreviewed ones merge GitHub's current head (still race-guarded).
            if (t.w) await t.w.mergePR(m.method);
            else await mergePullRequest(t.repo, t.number, m.method, (await getPR(t.repo, t.number)).headSha);
            wss.clients.forEach(sendState); send(ws, { type: 'merged', key: m.key }); break;
          }
          case 'createPR': {
            const url = await reg.get(m.id).createPR(String(m.title ?? '').trim().slice(0, 200), String(m.body ?? '').slice(0, 20000), m.subRepo ? String(m.subRepo) : undefined);
            wss.clients.forEach(sendState); send(ws, { type: 'prDone', id: m.id, url }); break;
          }
          case 'diff': {
            const w = reg.get(m.id), file = String(m.path ?? '');
            const text = await w.diff(file);
            send(ws, { type: 'diff', id: m.id, path: file, text }); break;
          }
          case 'select': { const w = reg.get(m.id); await w.open(); const snap = w.snapshot(); send(ws, { type: 'snapshot', id: m.id, data: { ...snap, placed: await layoutPlan(snap.plan) } }); break; }
          case 'chat': await reg.get(m.id).chatSend(String(m.text ?? '').slice(0, 20000)); break;
          case 'abort': reg.get(m.id).abort(); break;
          case 'answer': {
            const answers = Object.fromEntries(Object.entries(m.answers ?? {}).map(([q, a]) => [String(q).slice(0, 2000), String(a).slice(0, 4000)]));
            reg.get(m.id).answer(String(m.qid ?? ''), answers); break;
          }
          case 'remove': await reg.remove(m.id); break;
        }
      } catch (e: any) { send(ws, { type: 'error', text: e.message }); }
    });
  });
  return wss;
}
