const env = process.env;
const required = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SERVER_KEY'];
const missing = required.filter((k) => !env[k]);
if (missing.length) console.error(`Missing settings: ${missing.join(', ')}. The website will run on its built-in content only.`);

export const config = {
  port: Number(env.PORT) || 3000,
  production: env.NODE_ENV === 'production' || Boolean(env.RAILWAY_ENVIRONMENT),
  configured: missing.length === 0,
  supabaseUrl: env.SUPABASE_URL || 'http://127.0.0.1:1',
  supabaseKey: env.SUPABASE_PUBLISHABLE_KEY || 'missing',
  serverKey: env.SERVER_KEY || '',
  // Address used in emails. Set PUBLIC_URL once the church's own domain points here.
  publicUrl: (env.PUBLIC_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${env.PORT || 3000}`)).replace(/\/$/, ''),
  canonicalHosts: ['crossfireworshipcenter.org', 'www.crossfireworshipcenter.org'],
  setupToken: env.SETUP_TOKEN || '',
  resendKey: env.RESEND_API_KEY || '',
  resendWebhookSecret: env.RESEND_WEBHOOK_SECRET || '',
  mailFrom: env.MAIL_FROM || 'Crossfire Worship Center <notifications@notify.crossfireworshipcenter.org>',
};
