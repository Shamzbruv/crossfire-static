// Sign-in sessions for the admin portal. Tokens live in HttpOnly cookies that
// page scripts cannot read; the database checks the token on every request.
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from './config.js';
import { asUser, authClient, hashToken, must, newToken, server, staffAccount } from './supabase.js';
import { clientIp, httpError, parseCookies } from './http.js';
import { queueEmail } from './mail.js';
import { tick } from './worker.js';

const prefix = config.production ? '__Host-' : '';
const ACCESS = `${prefix}cf_access`; const REFRESH = `${prefix}cf_refresh`;
const cookieOptions = { httpOnly: true, secure: config.production, sameSite: 'strict', path: '/' };
const setSession = (res, s) => {
  res.cookie(ACCESS, s.access_token, { ...cookieOptions, maxAge: 7 * 86400e3 });
  res.cookie(REFRESH, s.refresh_token, { ...cookieOptions, maxAge: 7 * 86400e3 });
};
const clearSession = (res) => { res.clearCookie(ACCESS, cookieOptions); res.clearCookie(REFRESH, cookieOptions); };
const claims = (token) => { try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url')); } catch { return null; } };

// Several requests can arrive with the same expired token: refresh it once.
const refreshing = new Map();
function refresh(token) {
  if (!refreshing.has(token)) {
    const job = authClient().refreshSession({ refresh_token: token }).then(({ data, error }) => { if (error) throw error; return data.session; });
    refreshing.set(token, job);
    const forget = () => setTimeout(() => refreshing.delete(token), 10_000).unref();
    job.then(forget, forget);
  }
  return refreshing.get(token);
}

/** The signed-in, active staff member behind a request, or null. */
export async function currentStaff(req, res) {
  const cookies = parseCookies(req);
  let token = cookies[ACCESS];
  const load = async () => {
    const id = claims(token)?.sub;
    if (!id) return null;
    const db = asUser(token);
    const { data, error } = await db.from('profiles').select('id,full_name,email,role,status,last_seen_at,roles(label,permissions)').eq('id', id).maybeSingle();
    if (error) { if (/^PGRST30/.test(error.code || '')) return null; throw Object.assign(new Error(error.message), { code: error.code }); }
    if (!data || data.status !== 'active') return null;
    return { db, id: data.id, name: data.full_name, email: data.email, role: data.role, roleLabel: data.roles.label, lastSeen: data.last_seen_at, permissions: data.roles.permissions, can: (p) => data.roles.permissions.includes(p) };
  };
  if (!token || (claims(token)?.exp ?? 0) * 1000 < Date.now() + 30_000) {
    if (!cookies[REFRESH]) return null;
    try { const session = await refresh(cookies[REFRESH]); token = session.access_token; setSession(res, session); } catch (error) {
      if (error?.status >= 500 || error?.name === 'AuthRetryableFetchError') throw httpError(503, 'The sign-in service is not answering. Please try again shortly.');
      clearSession(res); return null;
    }
  }
  return load();
}

/** Other websites cannot send this header, which blocks forged requests. */
export function sameSiteOnly(req, _res, next) {
  if (!['GET', 'HEAD'].includes(req.method) && req.get('x-requested-with') !== 'crossfire-admin') throw httpError(403, 'This request did not come from the admin portal.');
  next();
}
export async function requireStaff(req, res, next) {
  req.staff = await currentStaff(req, res);
  if (!req.staff) return res.status(401).json({ error: 'Please sign in.' });
  if (!req.staff.lastSeen || Date.now() - new Date(req.staff.lastSeen) > 5 * 60_000) server.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', req.staff.id).then(() => {}, () => {});
  next();
}
export const allow = (perm) => (req, _res, next) => { if (!req.staff.can(perm)) throw httpError(403, 'Your role does not include this.'); next(); };

// ---------------------------------------------------------------- routes
export const authRoutes = express.Router();
const limit = (max, minutes) => rateLimit({ windowMs: minutes * 60_000, limit: max, keyGenerator: clientIp, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many attempts. Please wait a few minutes and try again.' } });
const perAccount = rateLimit({ windowMs: 15 * 60_000, limit: 10, keyGenerator: (req) => String(req.body?.email).trim().toLowerCase(), skipSuccessfulRequests: true, standardHeaders: false, legacyHeaders: false, message: { error: 'Too many attempts for this account. Please wait 15 minutes or reset your password.' } });
const email = z.string().trim().toLowerCase().max(200).pipe(z.email('Enter a valid email address.'));
const password = z.string().min(10, 'Use at least 10 characters.').max(72, 'Use at most 72 characters.');
const parse = (schema, value) => { const r = schema.safeParse(value); if (!r.success) throw httpError(400, r.error.issues[0].message); return r.data; };

authRoutes.post('/login', limit(20, 15), perAccount, async (req, res) => {
  const body = parse(z.object({ email, password: z.string().min(1, 'Enter your password.').max(200) }), req.body);
  const { data, error } = await authClient().signInWithPassword(body);
  if (error) {
    if (!error.status || error.status >= 500) throw httpError(503, 'The sign-in service is not answering. Please try again shortly.');
    throw httpError(401, 'That email and password do not match an active account.');
  }
  const { data: profile } = await asUser(data.session.access_token).from('profiles').select('id').eq('id', data.user.id).maybeSingle();
  if (!profile) throw httpError(401, 'That email and password do not match an active account.');
  setSession(res, data.session);
  res.json({ ok: true });
});
authRoutes.post('/logout', async (req, res) => {
  const token = parseCookies(req)[ACCESS];
  if (token) await fetch(`${config.supabaseUrl}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: config.supabaseKey, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  clearSession(res);
  res.json({ ok: true });
});

// ---- Forgotten password
authRoutes.post('/forgot', limit(5, 15), async (req, res) => {
  const body = parse(z.object({ email }), req.body);
  // Answer first, so the reply is the same whether or not the account exists.
  res.json({ message: 'If that address belongs to a staff account, a reset link is on its way.' });
  try {
    const profile = await must(server.from('profiles').select('id,full_name,email').eq('email', body.email).eq('status', 'active').maybeSingle());
    if (!profile) return;
    const token = newToken();
    await must(server.from('password_resets').insert({ profile_id: profile.id, token_hash: hashToken(token) }));
    await queueEmail('password_reset', profile.email, { name: profile.full_name }, `${config.publicUrl}/admin#/reset/${token}`);
    tick();
  } catch (error) { console.error('Password reset could not be started:', error.message); }
});

const now = () => new Date().toISOString();
const openInvitation = (token) => server.from('invitations').select('id,email,full_name,role,roles(label)').eq('token_hash', hashToken(token)).is('accepted_at', null).is('revoked_at', null).gt('expires_at', now()).maybeSingle();
const expired = () => httpError(410, 'This link has expired or has already been used. Ask for a new one.');

authRoutes.post('/invitation', limit(30, 15), async (req, res) => {
  const invitation = await must(openInvitation(req.body?.token));
  if (!invitation) throw expired();
  res.json({ name: invitation.full_name, email: invitation.email, role: invitation.roles.label });
});
authRoutes.post('/accept', limit(10, 15), async (req, res) => {
  const body = parse(z.object({ token: z.string().min(20).max(100), password }), req.body);
  // Marking it used first means the same link cannot create two accounts.
  const claimed = await must(server.from('invitations').update({ accepted_at: now() }).eq('token_hash', hashToken(body.token)).is('accepted_at', null).is('revoked_at', null).gt('expires_at', now()).select().maybeSingle());
  if (!claimed) throw expired();
  let userId;
  try {
    ({ userId } = await staffAccount('create', { email: claimed.email, password: body.password }));
    await must(server.from('profiles').insert({ id: userId, full_name: claimed.full_name, email: claimed.email.toLowerCase(), role: claimed.role }));
  } catch (error) {
    if (userId) await staffAccount('delete', { userId }).catch(() => {});
    await must(server.from('invitations').update({ accepted_at: null }).eq('id', claimed.id));
    if (error.code === 'email_exists') throw httpError(409, 'An account with this email address already exists. Try signing in or resetting your password.');
    if (error.code === 'weak_password') throw httpError(400, error.message);
    throw error;
  }
  res.json({ email: claimed.email });
});
authRoutes.post('/reset', limit(10, 15), async (req, res) => {
  const body = parse(z.object({ token: z.string().min(20).max(100), password }), req.body);
  const claimed = await must(server.from('password_resets').update({ used_at: now() }).eq('token_hash', hashToken(body.token)).is('used_at', null).gt('expires_at', now()).select('id,profile_id').maybeSingle());
  if (!claimed) throw expired();
  try { await staffAccount('set_password', { userId: claimed.profile_id, password: body.password }); } catch (error) {
    await must(server.from('password_resets').update({ used_at: null }).eq('id', claimed.id));
    if (error.code === 'weak_password' || error.code === 'same_password') throw httpError(400, error.message);
    throw error;
  }
  await must(server.from('password_resets').update({ used_at: now() }).eq('profile_id', claimed.profile_id).is('used_at', null));
  await must(server.rpc('end_sessions', { p_user: claimed.profile_id }));
  res.json({ ok: true });
});

// ---- First account. Works only while there are no accounts at all.
const setupNeeded = async () => Boolean(config.setupToken) && (await must(server.from('profiles').select('id').limit(1))).length === 0;
authRoutes.get('/setup', async (_req, res) => res.json({ needed: await setupNeeded() }));
authRoutes.post('/setup', limit(10, 15), async (req, res) => {
  const body = parse(z.object({ token: z.string().max(200), full_name: z.string().trim().min(2, 'Enter your name.').max(120), email, password }), req.body);
  const given = Buffer.from(hashToken(body.token)); const expected = Buffer.from(hashToken(config.setupToken));
  if (!(await setupNeeded()) || !timingSafeEqual(given, expected)) throw httpError(403, 'Setup is already complete, or the link is not right.');
  const { userId } = await staffAccount('create', { email: body.email, password: body.password });
  try { await must(server.rpc('create_first_admin', { p_id: userId, p_name: body.full_name, p_email: body.email })); } catch (error) { await staffAccount('delete', { userId }).catch(() => {}); throw error; }
  res.json({ ok: true });
});
