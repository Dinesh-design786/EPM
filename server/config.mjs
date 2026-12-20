const SUPABASE_URL_RE = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/;

export function loadConfig(env = process.env) {
  const missing = [];
  for (const name of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY']) {
    if (!env[name] || !String(env[name]).trim()) missing.push(name);
  }
  if (missing.length) {
    throw Error(
      'Missing required cloud configuration in .env: ' +
        missing.join(', ') +
        '. Local SQLite fallback is disabled; configure live Supabase keys.',
    );
  }

  const supabaseUrl = env.SUPABASE_URL.trim().replace(/\/$/, '');
  if (!SUPABASE_URL_RE.test(supabaseUrl)) {
    throw Error('SUPABASE_URL must be a valid https://<project-ref>.supabase.co URL.');
  }

  const port = Number(env.EPM_PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('EPM_PORT must be a valid TCP port (1-65535).');
  }
  const host = (env.EPM_HOST || '127.0.0.1').trim();
  const rawOrigin = (env.EPM_APP_ORIGIN || `http://${host}:${port}`).trim();
  if (!URL.canParse(rawOrigin)) {
    throw Error('EPM_APP_ORIGIN must be a valid URL (e.g. https://jobs.example.com).');
  }
  const originUrl = new URL(rawOrigin);
  const origin = originUrl.origin;
  const secure = originUrl.protocol === 'https:';
  const nodeEnv = env.EPM_NODE_ENV || 'production';

  const razorpayKeyId = (env.RAZORPAY_KEY_ID || '').trim();
  const razorpayKeySecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const razorpayWebhookSecret = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const razorpayAny = Boolean(razorpayKeyId || razorpayKeySecret || razorpayWebhookSecret);
  if (razorpayAny && !(razorpayKeyId && razorpayKeySecret && razorpayWebhookSecret)) {
    throw Error(
      'Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET together.',
    );
  }

  const encryptionKeyRaw = (env.EPM_ENCRYPTION_KEY || '').trim();
  let encryptionKey = null;
  if (encryptionKeyRaw) {
    encryptionKey = Buffer.from(encryptionKeyRaw, 'base64');
    if (encryptionKey.length !== 32) {
      throw Error('EPM_ENCRYPTION_KEY must decode to exactly 32 bytes (base64).');
    }
  }

  const ingestSecret = (env.EPM_INGEST_SECRET || '').trim();
  if (ingestSecret && ingestSecret.length < 32) {
    throw Error('EPM_INGEST_SECRET must be at least 32 characters long.');
  }

  const firebaseApiKey = (env.FIREBASE_API_KEY || '').trim();
  const firebaseProjectId = (env.FIREBASE_PROJECT_ID || '').trim();
  const firebaseAppId = (env.FIREBASE_APP_ID || '').trim();
  const firebase =
    firebaseApiKey && firebaseProjectId && firebaseAppId
      ? {
          apiKey: firebaseApiKey,
          projectId: firebaseProjectId,
          appId: firebaseAppId,
          authDomain: firebaseProjectId + '.firebaseapp.com',
        }
      : null;

  return {
    host,
    port,
    origin,
    originHost: originUrl.host,
    secure,
    nodeEnv,
    trustProxy: env.EPM_TRUST_PROXY === 'true',
    requireAdminMfa: env.EPM_REQUIRE_ADMIN_MFA !== 'false',
    authEmailsEnabled: env.EPM_AUTH_EMAILS === 'true',
    resumeBucket: (env.EPM_RESUME_BUCKET || 'epm-resumes').trim(),
    supabase: {
      url: supabaseUrl,
      publishableKey: env.SUPABASE_PUBLISHABLE_KEY.trim(),
      secretKey: env.SUPABASE_SECRET_KEY.trim(),
    },
    firebase,
    razorpay: razorpayAny
      ? {
          keyId: razorpayKeyId,
          keySecret: razorpayKeySecret,
          webhookSecret: razorpayWebhookSecret,
        }
      : null,
    encryptionKey,
    ingestSecret: ingestSecret || null,
  };
}
