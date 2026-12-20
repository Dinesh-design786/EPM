import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmationPolicy } from '../server/auth/confirmation.mjs';

test('confirmation requests are paused by default', async () => {
  await assert.rejects(confirmationPolicy().reserve('candidate@company.com'), { status: 503 });
});

test('invalid and reserved addresses never consume the delivery budget', async () => {
  const mail = confirmationPolicy(true);
  for (const email of ['test@example.org', 'a@host.test', 'a@-host.com', 'a..b@host.com', 'a@b@c.com']) {
    await assert.rejects(mail.reserve(email), { status: 400 });
  }
  for (let i = 0; i < 10; i++) await mail.reserve('user' + i + '@company.com', 0);
  await assert.rejects(mail.reserve('other@company.com', 1), { status: 429 });
});

test('duplicate requests must wait for the full cooldown', async () => {
  const mail = confirmationPolicy(true);
  await mail.reserve('candidate@company.com', 0);
  await assert.rejects(mail.reserve('candidate@company.com', 3599999), { status: 429 });
  await mail.reserve('candidate@company.com', 3600000);
});

test('confirmation policy delegates rate limits to injected distributed limiter', async () => {
  const calls = [];
  const limiter = async (bucket, limit, windowSec) => {
    calls.push({ bucket, limit, windowSec });
    return bucket.includes(':global') ? false : true;
  };
  const mail = confirmationPolicy(true, limiter);
  await assert.rejects(mail.reserve('candidate@company.com'), { status: 429 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].limit, 1);
  assert.equal(calls[1].limit, 10);
});
