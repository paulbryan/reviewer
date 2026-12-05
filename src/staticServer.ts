import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PROJECT_ROOT } from './paths.js';

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

export function createStaticHandler() {
  // Production static files: compressed once (brotli, else gzip) and cached in memory; hashed assets are immutable.
  const dist = path.join(PROJECT_ROOT, 'dist');
  const cache = new Map<string, { body: Buffer; enc?: string; type: string; mtime: number }>();
  const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg']);
  const serveStatic = (req: http.IncomingMessage, res: http.ServerResponse) => {
    let f = path.join(dist, decodeURIComponent((req.url ?? '/').split('?')[0]));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
    const ext = path.extname(f), accept = String(req.headers['accept-encoding'] ?? '');
    const enc = !COMPRESSIBLE.has(ext) ? undefined : /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : undefined;
    const key = `${f}|${enc}`, mtime = fs.statSync(f).mtimeMs;
    let hit = cache.get(key);
    if (!hit || hit.mtime !== mtime) {
      const raw = fs.readFileSync(f);
      const body = enc === 'br' ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : enc === 'gzip' ? zlib.gzipSync(raw, { level: 9 }) : raw;
      cache.set(key, hit = { body, enc, type: MIME[ext] ?? 'application/octet-stream', mtime });
    }
    res.writeHead(200, {
      'Content-Type': hit.type, 'Content-Length': hit.body.length, Vary: 'Accept-Encoding',
      'Cache-Control': f.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...(hit.enc ? { 'Content-Encoding': hit.enc } : {}),
    });
    res.end(hit.body);
  };

  return serveStatic;
}
