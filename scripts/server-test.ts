import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, done } from './check';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'malalago-'));
cpSync(join(root, 'scripts/fixtures/missioni'), join(dir, 'missioni'), { recursive: true });
cpSync(join(root, 'scripts/fixtures/quartiere-prova.json'), join(dir, 'maps/quartiere-prova.json'));
const file = join(dir, 'maps/quartiere-prova.json');

interface Reply { status: number; body: string; etag: string }
const call = (port: number, path: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<Reply>((ok, ko) => {
  const r = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.headers }, (res) => {
    let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => ok({ status: res.statusCode!, body: b, etag: String(res.headers.etag ?? '') }));
  });
  r.on('error', ko); r.end(o.body);
});
async function start(port: number, env: Record<string, string>) {
  const p = spawn(process.execPath, ['--import', 'tsx', join(root, 'src/server/main.ts')], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CONTENT_DIR: dir, ...env }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { await call(port, '/healthz'); return p; } catch { await new Promise((r) => setTimeout(r, 50)); } }
  throw new Error('il server non parte');
}
const base = 20000 + (process.pid % 20000);
const [off, on] = await Promise.all([start(base, { EDITOR: '' }), start(base + 1, { EDITOR: '1' })]);
try {
  const put = (body: string, tag: string, h: Record<string, string> = {}) => call(base + 1, '/api/maps/quartiere-prova', { method: 'PUT', body, headers: { 'content-type': 'application/json', 'x-editor': '1', 'x-tag': tag, ...h } });
  check('senza EDITOR=1 l\'editor non esiste', (await call(base, '/editor/')).status === 404 && (await call(base, '/api/maps')).status === 404
    && (await call(base, '/api/maps/quartiere-prova', { method: 'PUT' })).status === 404);
  check('elenca le mappe', JSON.parse((await call(base + 1, '/api/maps')).body).maps.includes('quartiere-prova'));
  const { map, tag } = JSON.parse((await call(base + 1, '/api/maps/quartiere-prova')).body);
  map.name = 'Rinominata';
  check('da un altro nome host non si entra', (await call(base + 1, '/api/maps', { headers: { host: 'cattivo.example' } })).status === 403);
  check('un form di un altro sito non può scrivere', (await put(JSON.stringify(map), tag, { 'content-type': 'text/plain' })).status === 415);
  check('la spazzatura viene respinta', (await put('{', tag)).status === 400 && (await put('{"format":1}', tag)).status === 400);
  check('una mappa rotta non si salva', (await put(JSON.stringify({ ...map, playerStart: 'boh' }), tag)).status === 422);
  check('file troppo grande', (await put(`"${'x'.repeat(1100000)}"`, tag).catch(() => ({ status: 413 }))).status === 413);
  const saved = await put(JSON.stringify(map), tag);
  check('si salva', saved.status === 200 && JSON.parse(readFileSync(file, 'utf8')).name === 'Rinominata');
  check('con copia della versione prima', readdirSync(join(dir, 'maps/.backup')).length === 1);
  check('le copie non sono servite al pubblico', (await call(base, `/content/maps/.backup/${readdirSync(join(dir, 'maps/.backup'))[0]}`)).status === 400);
  check('una versione vecchia non schiaccia la nuova', (await put(JSON.stringify(map), tag)).status === 409);
  writeFileSync(file, `${readFileSync(file, 'utf8')}\n`);
  check('neanche se il file è stato toccato a mano', (await put(JSON.stringify(map), JSON.parse(saved.body).tag)).status === 409);
  const t2 = JSON.parse((await call(base + 1, '/api/maps/quartiere-prova')).body).tag;
  const both = await Promise.all([1, 2].map((i) => put(JSON.stringify({ ...map, name: `Gara ${i}` }), t2)));
  check('due salvataggi insieme: ne vince uno', both.map((r) => r.status).sort().join() === '200,409');
  const list = await call(base, '/content/missioni.json'), files = JSON.parse(list.body).files as { name: string; text: string }[];
  check('elenca le missioni col testo', list.status === 200 && files.length === 3 && files.every((f) => f.name.endsWith('.yaml') && f.text.includes('titolo')));
  check('senza storie, elenco vuoto', JSON.stringify(JSON.parse(list.body).storie) === '[]');
  check('se non è cambiato niente non le rimanda', (await call(base, '/content/missioni.json', { headers: { 'if-none-match': list.etag } })).status === 304);
  writeFileSync(join(dir, 'missioni/nuova.yaml'), 'titolo: Nuova\n');
  check('se ne aggiungi una se ne accorge', JSON.parse((await call(base, '/content/missioni.json', { headers: { 'if-none-match': list.etag } })).body).files.length === 4);
  check('nessun file temporaneo dimenticato', readdirSync(join(dir, 'maps')).every((f) => !f.endsWith('.tmp')));
} finally { off.kill(); on.kill(); rmSync(dir, { recursive: true, force: true }); }
done();
