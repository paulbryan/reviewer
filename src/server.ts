import http from 'node:http';
import path from 'node:path';
import { createServer as createVite } from 'vite';
import type { WorkspaceRegistry } from './Workspace.js';
import { PROJECT_ROOT } from './paths.js';
import { createStaticHandler } from './staticServer.js';
import { attachWebSocket } from './wsHandlers.js';

export async function startUiServer(reg: WorkspaceRegistry, port: number) {
  const dev = process.env.NODE_ENV !== 'production';
  const vite = dev ? await createVite({ root: path.join(PROJECT_ROOT, 'ui'), configFile: path.join(PROJECT_ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: { port: port + 100 } }, appType: 'spa', logLevel: 'warn' }) : undefined;
  const serveStatic = createStaticHandler();
  const server = http.createServer((req, res) => (vite ? vite.middlewares(req, res) : serveStatic(req, res)));
  const wss = attachWebSocket(server, reg);

  await new Promise<void>((r, j) => { server.once('error', j); server.listen(port, process.env.HOST ?? '127.0.0.1', r); });
  return { close: async () => { wss.close(); await vite?.close(); server.close(); } };
}
