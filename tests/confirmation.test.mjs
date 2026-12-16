import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { confirmationPolicy } from '../server/auth/confirmation.mjs';

test('confirmation requests are paused by default', () => {
  assert.throws(() => confirmationPolicy().reserve('candidate@company.com'), { status: 503 });
});

test('invalid and reserved addresses never consume the delivery budget', () => {
  const mail = confirmationPolicy(true);
  for (const email of ['test@example.org', 'a@host.test', 'a@-host.com', 'a..b@host.com', 'a@b@c.com']) {
    assert.throws(() => mail.reserve(email), { status: 400 });
  }
  for (let i = 0; i < 10; i++) mail.reserve('user' + i + '@company.com', 0);
  assert.throws(() => mail.reserve('other@company.com', 1), { status: 429 });
});

test('duplicate requests must wait for the full cooldown', () => {
  const mail = confirmationPolicy(true);
  mail.reserve('candidate@company.com', 0);
  assert.throws(() => mail.reserve('candidate@company.com', 3599999), { status: 429 });
  mail.reserve('candidate@company.com', 3600000);
});

test('cloud registration and resend stop before any outgoing request', async (t) => {
  // Node runs each test file in its own process. Never use a live project here.
  process.env.SUPABASE_URL = 'https://offline.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'offline';
  process.env.EPM_JOBS_KEY = 'offline';
  delete process.env.SUPABASE_SECRET_KEY;
  delete process.env.EPM_AUTH_EMAILS;
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'));
  const { candidateAuth } = await import('../server/auth/candidates.mjs');
  const auth = candidateAuth({ exec() {} }, 'http://localhost', async () => ({
    email: 'candidate@company.com', password: randomUUID(),
  }));
  for (const action of ['register', 'resend']) {
    const url = new URL('/api/candidate/' + action, 'http://localhost');
    await assert.rejects(auth.route({ method: 'POST' }, {}, url, () => {}), { status: 503 });
  }
  assert.equal(network.mock.callCount(), 0);
});
