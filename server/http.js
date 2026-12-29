import { ipKeyGenerator } from 'express-rate-limit';
/** Railway's edge sets X-Real-IP to the visitor's address. */
export const clientIp = (req) => ipKeyGenerator(req.get('x-real-ip') || req.ip || 'unknown');
export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* not ours */ } }
  }
  return out;
}
export const httpError = (status, message) => Object.assign(new Error(message), { status });
