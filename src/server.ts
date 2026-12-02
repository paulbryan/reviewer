import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { createServer as createVite } from 'vite';
import { listOpenPRs, mergeMethods, toRepo, validRepo } from './github.js';
import { CRITERIA, type WorkspaceRegistry } from './Workspace.js';
import { fileDiff } from './DiffService.js';
import { PROJECT_ROOT } from './paths.js';

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

export async function startUiServer(reg: WorkspaceRegistry, port: number) {
  const dev = process.env.NODE_ENV !== 'production';
  const vite = dev ? await createVite({ root: path.join(PROJECT_ROOT, 'ui'), configFile: path.join(PROJECT_ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: { port: port + 100 } }, appType: 'spa', logLevel: 'warn' }) : undefined;

  const server = http.createServer((req, res) => {
    if (vite) return vite.middlewares(req, res);
    const dist = path.join(PROJECT_ROOT, 'dist');
    let f = path.join(dist, decodeURIComponent((req.url ?? '/').split('?')[0]));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });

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
  reg.on('event', (e) => (e.type === 'workspaces' ? wss.clients.forEach(sendState) : broadcast(e)));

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
          case 'mergeMethods': { const w = reg.get(m.id); send(ws, { type: 'mergeMethods', id: m.id, methods: await mergeMethods(w.meta.repo ?? '') }); break; }
          case 'mergePR': {
            if (!['merge', 'squash', 'rebase'].includes(m.method)) throw new Error('Unknown merge method');
            await reg.get(m.id).mergePR(m.method);
            wss.clients.forEach(sendState); send(ws, { type: 'merged', id: m.id }); break;
          }
          case 'createPR': {
            const url = await reg.get(m.id).createPR(String(m.title ?? '').trim().slice(0, 200), String(m.body ?? '').slice(0, 20000));
            wss.clients.forEach(sendState); send(ws, { type: 'prDone', id: m.id, url }); break;
          }
          case 'diff': {
            const w = reg.get(m.id), file = String(m.path ?? '');
            const text = await fileDiff(w.meta.cwd, w.meta.base, file, w.files.find((f) => f.path === file)?.status);
            send(ws, { type: 'diff', id: m.id, path: file, text }); break;
          }
          case 'select': { const w = reg.get(m.id); await w.open(); send(ws, { type: 'snapshot', id: m.id, data: w.snapshot() }); break; }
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

  await new Promise<void>((r, j) => { server.once('error', j); server.listen(port, '127.0.0.1', r); });
  return { close: async () => { wss.close(); await vite?.close(); server.close(); } };
}
