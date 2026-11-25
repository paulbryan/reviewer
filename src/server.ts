import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { createServer as createVite } from 'vite';
import { listOpenPRs, validRepo } from './github.js';
import { CRITERIA, type WorkspaceRegistry } from './Workspace.js';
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
          case 'addRepo':
            if (!validRepo(m.repo)) throw new Error('Repo must look like owner/name');
            if (!reg.config.repos.includes(m.repo)) { reg.config.repos.push(m.repo); await reg.saveConfig(); }
            wss.clients.forEach(sendState); break;
          case 'removeRepo':
            reg.config.repos = reg.config.repos.filter((r) => r !== m.repo); await reg.saveConfig();
            wss.clients.forEach(sendState); break;
          case 'listPRs': send(ws, { type: 'prs', repo: m.repo, prs: await listOpenPRs(m.repo) }); break;
          case 'startReview': { const w = await reg.startPR(m.repo, Number(m.number)); send(ws, { type: 'started', id: w.meta.id }); break; }
          case 'select': { const w = reg.get(m.id); await w.open(); send(ws, { type: 'snapshot', id: m.id, data: w.snapshot() }); break; }
          case 'chat': await reg.get(m.id).chatSend(String(m.text ?? '').slice(0, 20000)); break;
          case 'abort': reg.get(m.id).abort(); break;
          case 'remove': await reg.remove(m.id); break;
        }
      } catch (e: any) { send(ws, { type: 'error', text: e.message }); }
    });
  });

  await new Promise<void>((r, j) => { server.once('error', j); server.listen(port, '127.0.0.1', r); });
  return { close: async () => { wss.close(); await vite?.close(); server.close(); } };
}
