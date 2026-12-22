import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { validateMap } from '../shared/citymap';
import { formatMap, MAP_ID, parseMap } from '../shared/mapfile';

const MAX_BODY = 1024 * 1024;
const BACKUPS = 10;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
type Log = (level: string, msg: string, extra?: Record<string, unknown>) => void;

const tagOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 20);

/**
 * GET /api/maps, GET /api/maps/:id, PUT /api/maps/:id.
 * Only mounted with EDITOR=1. There is no login, so it answers to local names only: that shuts out both
 * other machines and web pages that resolve their own domain to 127.0.0.1.
 */
export function editorApi(dir: string, headers: Record<string, string>, log: Log) {
  const send = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) =>
    res.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }).end(JSON.stringify(body));
  const read = (id: string) => readFile(join(dir, `${id}.json`), 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
  let queue: Promise<unknown> = Promise.resolve();

  const body = async (req: IncomingMessage) => {
    const parts: Buffer[] = [];
    let n = 0;
    for await (const c of req) { n += (c as Buffer).length; if (n > MAX_BODY) throw Object.assign(new Error('File troppo grande'), { status: 413 }); parts.push(c as Buffer); }
    return Buffer.concat(parts).toString('utf8');
  };

  const save = async (id: string, text: string, match: string | undefined) => {
    let map;
    try { map = parseMap(JSON.parse(text)); } catch (e) { return { status: 400, body: { error: (e as Error).message } }; }
    if (map.id !== id) return { status: 400, body: { error: 'id della mappa diverso dal nome del file' } };
    const problems = validateMap(map);
    if (problems.length) return { status: 422, body: { error: 'La mappa ha errori', problems } };
    const current = await read(id);
    // Somebody edited the JSON by hand (or in another tab) since this copy was loaded.
    if ((current === null ? '' : tagOf(current)) !== (match ?? '')) return { status: 409, body: { error: current === null ? 'Il file non esiste più' : 'Il file è cambiato sul disco' } };
    const next = formatMap(map);
    if (current !== null && current !== next) {
      const bdir = join(dir, '.backup');
      await mkdir(bdir, { recursive: true });
      await writeFile(join(bdir, `${id}.${new Date().toISOString().replace(/[:.]/g, '-')}.json`), current);
      const old = (await readdir(bdir)).filter((f) => f.startsWith(`${id}.`)).sort().slice(0, -BACKUPS);
      await Promise.all(old.map((f) => rm(join(bdir, f), { force: true })));
    }
    // Write aside, then rename: a crash halfway leaves the old map, not half of the new one.
    const tmp = join(dir, `.${id}.${randomUUID()}.tmp`);
    try { await writeFile(tmp, next); await rename(tmp, join(dir, `${id}.json`)); } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e; }
    log('info', 'mappa salvata', { id, bytes: next.length });
    return { status: 200, body: { ok: true, tag: tagOf(next) } };
  };

  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (!LOCAL.test(req.headers.host ?? '')) return send(res, 403, { error: 'Editor raggiungibile solo da localhost' });
      const path = (req.url ?? '').split('?')[0];
      if (path === '/api/maps' && req.method === 'GET') {
        return send(res, 200, { maps: (await readdir(dir)).filter((f) => /^[a-z0-9-]+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort() });
      }
      const id = path.startsWith('/api/maps/') ? path.slice('/api/maps/'.length) : '';
      if (!MAP_ID.test(id)) return send(res, 404, { error: 'Mappa inesistente' });
      if (req.method === 'GET') {
        const text = await read(id);
        return text === null ? send(res, 404, { error: 'Mappa inesistente' }) : send(res, 200, { map: JSON.parse(text), tag: tagOf(text) });
      }
      if (req.method !== 'PUT') return send(res, 405, { error: 'Metodo non ammesso' });
      // Both of these force a CORS preflight, which we never answer: other sites can't write here.
      if (req.headers['content-type'] !== 'application/json' || req.headers['x-editor'] !== '1') return send(res, 415, { error: 'Richiesta non valida' });
      const text = await body(req);
      // One write at a time, so the "has it changed?" check can't race another save.
      const job = queue.then(() => save(id, text, req.headers['x-tag'] as string | undefined));
      queue = job.catch(() => {});
      const r = await job;
      return send(res, r.status, r.body);
    } catch (e) {
      const err = e as NodeJS.ErrnoException & { status?: number };
      const readOnly = err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM';
      log('error', 'editor', { error: err.message, code: err.code });
      if (!res.headersSent) send(res, err.status ?? 500, { error: readOnly ? 'La cartella delle mappe non è scrivibile dal container' : err.status ? err.message : 'Errore del server' });
    }
  };
}
