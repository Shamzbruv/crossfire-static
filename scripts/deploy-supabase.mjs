// Applies new migrations to the live Supabase project, and keeps its settings
// as this repository describes them. Runs in GitHub Actions. The logs are
// public, so it prints file names and outcomes only.
import { readdirSync, readFileSync } from 'node:fs';

const { SUPABASE_ACCESS_TOKEN: token, SUPABASE_PROJECT_REF: ref } = process.env;
const api = async (method, path, body) => {
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await r.text(); if (!r.ok) throw new Error(`${method} ${path} failed (${r.status}): ${text.slice(0, 600)}`);
  return text ? JSON.parse(text) : null;
};
const sql = (query) => api('POST', '/database/query', { query });

const { status } = await api('GET', '');
if (status !== 'ACTIVE_HEALTHY') throw new Error(`The project is ${status}. Free projects pause when unused: restore it in the Supabase dashboard, then run this again.`);

await sql(`create schema if not exists private; create table if not exists private.schema_migrations (name text primary key, applied_at timestamptz not null default now()); alter table private.schema_migrations enable row level security;`);
const done = new Set((await sql('select name from private.schema_migrations')).map((r) => r.name));
for (const name of readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(name)) { console.log(`already applied  ${name}`); continue; }
  await sql(`begin;\n${readFileSync(`supabase/migrations/${name}`, 'utf8')}\ninsert into private.schema_migrations (name) values ('${name}');\ncommit;`);
  console.log(`applied          ${name}`);
}

const hash = readFileSync('supabase/server-key.sha256', 'utf8').trim();
if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('supabase/server-key.sha256 is not a SHA-256 value.');
await sql(`begin; delete from private.server_keys where key_hash <> '${hash}'; insert into private.server_keys (key_hash) values ('${hash}') on conflict do nothing; commit; notify pgrst, 'reload schema';`);
console.log('server key is current');

// Nobody can register themselves: accounts come from invitations only.
await api('PATCH', '/config/auth', { disable_signup: true, external_email_enabled: true, external_anonymous_users_enabled: false, password_min_length: 10 });
console.log('sign-in settings are current');

const [open] = await sql(`select count(*)::int as n from pg_tables where schemaname = 'public' and not rowsecurity`);
if (open.n) throw new Error(`${open.n} public tables have no row level security.`);
const keys = await api('GET', '/api-keys'); const publishable = keys.find((k) => k.type === 'publishable');
console.log(`every public table has row level security\npublishable key (safe to share): ${publishable?.api_key}`);
