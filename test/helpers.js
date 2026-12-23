// Points the tests at a local Supabase (npx supabase start). They create and
// delete data, so they refuse to run against anything that is not local.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';

const url = process.env.TEST_SUPABASE_URL || 'http://127.0.0.1:54321';
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(url)) throw new Error('Tests only run against a local Supabase.');
const status = Object.fromEntries(execFileSync('npx', ['--yes', 'supabase', 'status', '-o', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m[1], m[2]]));

export const SERVER_KEY = 'local-test-server-key';
Object.assign(process.env, { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY || status.ANON_KEY, SERVER_KEY, SETUP_TOKEN: 'local-setup-token', PUBLIC_URL: 'http://localhost', XDG_CACHE_HOME: tmpdir(), RESEND_API_KEY: '', RESEND_WEBHOOK_SECRET: `whsec_${Buffer.from('test-secret').toString('base64')}` });

export const sql = (text) => execFileSync('docker', ['exec', '-i', 'supabase_db_crossfire', 'psql', '-U', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], { input: text, encoding: 'utf8' }).trim();
sql(`insert into private.server_keys (key_hash) values ('${createHash('sha256').update(SERVER_KEY).digest('hex')}') on conflict do nothing;`);

export const { app } = await import('../server/index.js');
const listener = app.listen(0); await new Promise((r) => listener.once('listening', r));
export const base = `http://127.0.0.1:${listener.address().port}`;
export const stop = () => listener.close();

let visitor = 0;
/** A browser: keeps its own cookies and address. */
export function browser() {
  const jar = {}; const ip = `10.0.${++visitor >> 8}.${visitor & 255}`;
  const call = async (method, path, body, headers = {}) => {
    const form = body instanceof FormData;
    const r = await fetch(base + path, { method, redirect: 'manual', headers: { 'x-real-ip': ip, 'x-requested-with': 'crossfire-admin', cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(body && !form ? { 'content-type': 'application/json' } : {}), ...headers }, body: form ? body : body ? JSON.stringify(body) : undefined });
    for (const c of r.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); if (pair.slice(i + 1)) jar[pair.slice(0, i)] = pair.slice(i + 1); else delete jar[pair.slice(0, i)]; }
    const text = await r.text(); let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: r.status, data, headers: r.headers };
  };
  return { jar, get: (p, h) => call('GET', p, null, h), post: (p, b = {}, h) => call('POST', p, b, h), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p) };
}
