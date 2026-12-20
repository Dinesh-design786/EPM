import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../server/config.mjs';
import { decryptSecret, encryptSecret, hmacSha256Hex } from '../server/crypto.mjs';
import { redact } from '../server/logger.mjs';
import { requireAdmin, requireRole } from '../server/auth/rbac.mjs';
import { validateResumeFile } from '../server/storage.mjs';
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from '../server/routes/payments.mjs';
import { verifyIngestRequest } from '../server/routes/ingest.mjs';

test('config fails fast when live Supabase keys are missing (no SQLite fallback)', () => {
  assert.throws(() => loadConfig({}), /SUPABASE_URL/);
  assert.throws(
    () =>
      loadConfig({
        SUPABASE_URL: 'https://myproj.supabase.co',
        SUPABASE_PUBLISHABLE_KEY: 'pub',
        SUPABASE_SECRET_KEY: 'sec',
        RAZORPAY_KEY_ID: 'rzp_live_1',
      }),
    /RAZORPAY_KEY_SECRET/,
  );
});

test('config accepts valid production cloud env', () => {
  const cfg = loadConfig({
    SUPABASE_URL: 'https://myproj.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'pub',
    SUPABASE_SECRET_KEY: 'sec',
    EPM_APP_ORIGIN: 'https://jobs.epm.in',
    EPM_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    EPM_INGEST_SECRET: 'a'.repeat(32),
  });
  assert.equal(cfg.secure, true);
  assert.equal(cfg.originHost, 'jobs.epm.in');
  assert.equal(cfg.encryptionKey.length, 32);
});

test('AES-256-GCM encryption roundtrips BYOK secrets safely', () => {
  const key = randomBytes(32);
  const secret = 'sk-live-example-key-123456';
  const ciphertext = encryptSecret(secret, key);
  assert.notEqual(ciphertext, secret);
  assert.equal(decryptSecret(ciphertext, key), secret);
  assert.throws(() => decryptSecret(ciphertext, randomBytes(32)));
});

test('logger redacts credentials, tokens, cookies, and API keys', () => {
  const sanitized = redact({
    user: 'alice',
    apiKey: 'secret-value',
    nested: { authorization: 'Bearer xyz', password: 'pw', ok: 1 },
  });
  assert.equal(sanitized.user, 'alice');
  assert.equal(sanitized.apiKey, '[REDACTED]');
  assert.equal(sanitized.nested.authorization, '[REDACTED]');
  assert.equal(sanitized.nested.password, '[REDACTED]');
  assert.equal(sanitized.nested.ok, 1);
});

test('RBAC enforces roles and admin MFA (aal2)', () => {
  assert.throws(() => requireRole(null, ['admin']), { status: 401 });
  assert.throws(() => requireRole({ userId: '1', role: 'candidate', aal: 'aal1' }, ['admin']), {
    status: 403,
  });
  assert.throws(() => requireAdmin({ userId: '1', role: 'admin', aal: 'aal1' }, true), {
    status: 403,
  });
  const ok = requireAdmin({ userId: '1', role: 'admin', aal: 'aal2' }, true);
  assert.equal(ok.role, 'admin');
});

test('Razorpay webhook and checkout HMAC signatures verify strictly', () => {
  const raw = Buffer.from('{"event":"payment.captured"}');
  const webhookSecret = 'whsec_test_123';
  const goodSig = hmacSha256Hex(webhookSecret, raw);
  assert.equal(verifyRazorpayWebhookSignature(raw, goodSig, webhookSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(raw, goodSig + '00', webhookSecret), false);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from('{}'), goodSig, webhookSecret), false);

  const keySecret = 'rzp_secret_123';
  const checkoutSig = hmacSha256Hex(keySecret, 'order_1|pay_1');
  assert.equal(verifyRazorpayCheckoutSignature('order_1', 'pay_1', checkoutSig, keySecret), true);
  assert.equal(verifyRazorpayCheckoutSignature('order_1', 'pay_2', checkoutSig, keySecret), false);
});

test('ingestion endpoint verifies HMAC signature and shared ingest key', () => {
  const secret = 's'.repeat(40);
  const raw = Buffer.from('{"source":"greenhouse","jobs":[]}');
  const sig = hmacSha256Hex(secret, raw);
  assert.equal(verifyIngestRequest(raw, { 'x-epm-signature': sig }, secret), true);
  assert.equal(verifyIngestRequest(raw, { 'x-epm-ingest-key': secret }, secret), true);
  assert.equal(verifyIngestRequest(raw, { 'x-epm-ingest-key': 'wrong' }, secret), false);
  assert.equal(verifyIngestRequest(raw, {}, secret), false);
});

test('resume upload validation enforces magic bytes and allowed formats', () => {
  assert.doesNotThrow(() => validateResumeFile('cv.pdf', Buffer.from('%PDF-1.7 test')));
  assert.throws(() => validateResumeFile('cv.pdf', Buffer.from('not-a-pdf')), /PDF/);
  assert.doesNotThrow(() => validateResumeFile('cv.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])));
  assert.throws(() => validateResumeFile('cv.docx', Buffer.from('bad')), /DOCX/);
  assert.throws(() => validateResumeFile('evil.exe', Buffer.from('MZ')), /PDF, DOCX, or TXT/);
  assert.throws(() => validateResumeFile('notes.txt', Buffer.from([0x41, 0x00, 0x42])), /binary/);
});
