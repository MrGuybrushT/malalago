import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { editorApi } from './editor';

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? 'dist/public');
const CONTENT_DIR = resolve(process.env.CONTENT_DIR ?? 'content');
/** Off unless asked for: a public page that writes to disk is an invitation. */
const EDITOR = process.env.EDITOR === '1';

const log = (level: string, msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...extra }));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};
const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
};

async function serve(req: IncomingMessage, res: ServerResponse) {
  let path: string;
  try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.writeHead(400, HEADERS).end(); return; }
  if (path === '/editor') { res.writeHead(EDITOR ? 302 : 404, { ...HEADERS, location: '/editor/' }).end(); return; }
  if (path.startsWith('/editor/') && !EDITOR) { res.writeHead(404, HEADERS).end(); return; }
  const content = path.startsWith('/content/');
  const root = content ? CONTENT_DIR : STATIC_DIR;
  let rel = content ? path.slice('/content'.length) : path;
  if (rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(root, rel));
  if (!file.startsWith(root + sep) || file.includes('\0') || /[\\/]\./.test(file.slice(root.length))) { res.writeHead(400, HEADERS).end(); return; }
  try {
    if (!(await stat(file)).isFile()) throw new Error('not a file');
    const body = await readFile(file);
    res.writeHead(200, {
      ...HEADERS,
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'content-length': body.length,
      'cache-control': !content && rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { ...HEADERS, 'content-type': 'text/plain; charset=utf-8' }).end('non trovato');
  }
}

/** All the missions, and the story that ties them together, in one go, as text: the game does the reading. Empty folder, no missions, no drama. */
async function missions(req: IncomingMessage, res: ServerResponse) {
  try {
    const read = async (folder: string) => {
      const dir = join(CONTENT_DIR, folder), files: { name: string; text: string }[] = [];
      for (const name of (await readdir(dir).catch(() => [])).filter((f) => /^[^.].*\.ya?ml$/.test(f)).sort().slice(0, 200)) {
        const s = await stat(join(dir, name)).catch(() => null);
        if (s?.isFile()) files.push({ name, text: s.size > 64 * 1024 ? '' : await readFile(join(dir, name), 'utf8') });
      }
      return files;
    };
    const body = JSON.stringify({ files: await read('missioni'), storie: await read('storie') }), etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 20)}"`;
    const same = req.headers['if-none-match'] === etag;
    res.writeHead(same ? 304 : 200, { ...HEADERS, 'content-type': MIME['.json'], 'cache-control': 'no-cache', etag }).end(same || req.method === 'HEAD' ? undefined : body);
  } catch (e) {
    log('error', 'missioni', { error: (e as Error).message });
    if (!res.headersSent) res.writeHead(500, HEADERS).end();
  }
}

const editor = EDITOR ? editorApi(join(CONTENT_DIR, 'maps'), HEADERS, log) : null;

let draining = false;
const server = createServer((req, res) => {
  if (req.url === '/healthz') { res.writeHead(draining ? 503 : 200, { 'content-type': 'text/plain' }).end(draining ? 'draining' : 'ok'); return; }
  if (req.url?.startsWith('/api/')) {
    if (editor) void editor(req, res); else res.writeHead(404, HEADERS).end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, HEADERS).end(); return; }
  if (req.url?.split('?')[0] === '/content/missioni.json') { void missions(req, res); return; }
  void serve(req, res);
});
server.listen(PORT, HOST, () => log('info', 'in ascolto', { port: PORT, editor: EDITOR }));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => {
  if (draining) return;
  draining = true;
  log('info', 'spegnimento', { sig });
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 5000).unref();
});
