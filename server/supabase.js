import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';

const base = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const timeoutFetch = (url, init = {}) => fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(15000) });

/** The server acting for itself: public forms, email, published content. */
export const server = createClient(config.supabaseUrl, config.supabaseKey, {
  ...base, global: { fetch: timeoutFetch, headers: { 'x-server-key': config.serverKey } },
});

/** A staff member's own access. The database decides what they may see or change. */
export const asUser = (token) => createClient(config.supabaseUrl, config.supabaseKey, {
  ...base, global: { fetch: timeoutFetch, headers: { Authorization: `Bearer ${token}` } },
});

/** Sign-in calls use a fresh client so no session is ever shared between people. */
export const authClient = () => createClient(config.supabaseUrl, config.supabaseKey, { ...base, global: { fetch: timeoutFetch } }).auth;

/** Unwraps a Supabase result, throwing on error. */
export async function must(query) {
  const { data, error, count } = await query;
  if (error) throw Object.assign(new Error(error.message), { code: error.code, supabase: true, status: error.status });
  return count === null || count === undefined ? data : { rows: data, count };
}

/** Account changes that need elevated rights happen in the staff-accounts function. */
export async function staffAccount(action, body) {
  const r = await timeoutFetch(`${config.supabaseUrl}/functions/v1/staff-accounts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: config.supabaseKey, 'x-server-key': config.serverKey },
    body: JSON.stringify({ action, ...body }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `staff-accounts ${r.status}`), { code: data.code, accounts: true });
  return data;
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
