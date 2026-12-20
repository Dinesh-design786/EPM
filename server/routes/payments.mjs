import { hmacSha256Hex, safeEqualHex } from '../crypto.mjs';
import { body, rawBody, reject } from '../http.mjs';
import { log } from '../logger.mjs';
import { requireAuth } from '../auth/rbac.mjs';

export function verifyRazorpayWebhookSignature(rawBuffer, signatureHeader, webhookSecret) {
  if (!webhookSecret || !signatureHeader) return false;
  const expected = hmacSha256Hex(webhookSecret, rawBuffer);
  return safeEqualHex(expected, String(signatureHeader).trim());
}

export function verifyRazorpayCheckoutSignature(orderId, paymentId, signatureHeader, keySecret) {
  if (!keySecret || !orderId || !paymentId || !signatureHeader) return false;
  const expected = hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
  return safeEqualHex(expected, String(signatureHeader).trim());
}

export function createPaymentRoutes(supabase, config) {
  const { admin, unwrap } = supabase;

  async function activateViaRpc({ orderId, paymentId, amountPaise, currency, rawEvent }) {
    const { data, error } = await admin.rpc('epm_activate_subscription', {
      p_provider_order_id: orderId,
      p_provider_payment_id: paymentId,
      p_amount_paise: amountPaise,
      p_currency: currency,
      p_raw_event: rawEvent,
    });
    if (error) {
      log.error('Subscription activation RPC failed', { code: error.code, orderId, paymentId });
      reject(400, error.message || 'Could not activate subscription.');
    }
    return data;
  }

  async function route(req, res, url, session, json) {
    const path = url.pathname;
    const method = req.method;

    if (path === '/api/plans' && method === 'GET') {
      const plans = unwrap(
        await admin.from('plans').select('id, name, price_paise, currency, validity_days, credits').eq('active', true),
        'Load plans',
      );
      json(200, { plans: plans || [], paymentsEnabled: Boolean(config.razorpay) });
      return true;
    }

    if (path === '/api/payments/razorpay/order' && method === 'POST') {
      requireAuth(session, 'Sign in to purchase a plan.');
      if (!config.razorpay) {
        reject(503, 'Live Razorpay payments are not configured on this server.');
      }
      const input = await body(req);
      const planId = String(input?.planId || 'epm-starter-7d').trim();
      const plan = unwrap(
        await admin.from('plans').select('*').eq('id', planId).eq('active', true).maybeSingle(),
        'Load plan',
      );
      if (!plan) reject(404, 'Plan not found.');

      const authHeader =
        'Basic ' +
        Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: plan.price_paise,
          currency: plan.currency,
          receipt: `epm_${Date.now()}`,
          notes: { user_id: session.userId, plan_id: plan.id },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!rzpRes.ok) {
        log.error('Razorpay order creation failed', { status: rzpRes.status });
        reject(502, 'Could not initiate checkout with payment gateway.');
      }
      const order = await rzpRes.json();

      unwrap(
        await admin.from('payments').insert({
          user_id: session.userId,
          plan_id: plan.id,
          provider: 'razorpay',
          provider_order_id: order.id,
          amount_paise: plan.price_paise,
          currency: plan.currency,
          status: 'created',
        }),
        'Record payment order',
      );

      json(200, {
        keyId: config.razorpay.keyId,
        orderId: order.id,
        amount: plan.price_paise,
        currency: plan.currency,
        plan: { id: plan.id, name: plan.name, credits: plan.credits, validityDays: plan.validity_days },
      });
      return true;
    }

    if (path === '/api/payments/razorpay/verify' && method === 'POST') {
      requireAuth(session, 'Sign in to verify payment.');
      if (!config.razorpay) reject(503, 'Live Razorpay payments are not configured.');
      const input = await body(req);
      const orderId = String(input?.razorpay_order_id || '');
      const paymentId = String(input?.razorpay_payment_id || '');
      const signature = String(input?.razorpay_signature || '');
      if (
        !verifyRazorpayCheckoutSignature(orderId, paymentId, signature, config.razorpay.keySecret)
      ) {
        reject(400, 'Payment signature verification failed.');
      }

      const paymentRow = unwrap(
        await admin
          .from('payments')
          .select('id, user_id, amount_paise, currency')
          .eq('provider_order_id', orderId)
          .maybeSingle(),
        'Fetch payment order',
      );
      if (!paymentRow || paymentRow.user_id !== session.userId) {
        reject(404, 'Payment order not found.');
      }

      const result = await activateViaRpc({
        orderId,
        paymentId,
        amountPaise: paymentRow.amount_paise,
        currency: paymentRow.currency,
        rawEvent: { source: 'checkout_verify', orderId, paymentId },
      });
      json(200, result);
      return true;
    }

    // Machine-to-machine signed webhook (Browser Origin check bypassed in server.mjs)
    if (path === '/api/payments/razorpay/webhook' && method === 'POST') {
      if (!config.razorpay) reject(503, 'Webhook secret not configured.');
      const raw = await rawBody(req, 256000);
      const sig = req.headers['x-razorpay-signature'];
      if (!verifyRazorpayWebhookSignature(raw, sig, config.razorpay.webhookSecret)) {
        log.warn('Rejected invalid Razorpay webhook signature');
        reject(401, 'Invalid webhook signature.');
      }
      let event;
      try {
        event = JSON.parse(raw.toString('utf8'));
      } catch {
        reject(400, 'Invalid webhook payload.');
      }
      if (event.event === 'payment.captured') {
        const entity = event.payload?.payment?.entity;
        if (!entity?.order_id || !entity?.id) reject(400, 'Missing payment entity fields.');
        const result = await activateViaRpc({
          orderId: entity.order_id,
          paymentId: entity.id,
          amountPaise: entity.amount,
          currency: entity.currency || 'INR',
          rawEvent: event,
        });
        log.info('Razorpay payment.captured processed', {
          orderId: entity.order_id,
          paymentId: entity.id,
          duplicate: result.duplicate,
        });
        json(200, { ok: true, ...result });
        return true;
      }
      if (event.event === 'payment.failed') {
        const entity = event.payload?.payment?.entity;
        if (entity?.order_id) {
          await admin
            .from('payments')
            .update({ status: 'failed', raw_event: event })
            .eq('provider_order_id', entity.order_id)
            .eq('status', 'created');
        }
      }
      json(200, { ok: true, ignored: true });
      return true;
    }

    if (path === '/api/payments/history' && method === 'GET') {
      requireAuth(session, 'Sign in to view billing history.');
      const [subs, ledger] = await Promise.all([
        admin
          .from('subscriptions')
          .select('id, plan_id, status, credits_total, credits_remaining, starts_at, expires_at')
          .eq('user_id', session.userId)
          .order('created_at', { ascending: false }),
        admin
          .from('credit_ledger')
          .select('id, subscription_id, application_id, delta, reason, created_at')
          .eq('user_id', session.userId)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);
      json(200, {
        subscriptions: subs.data || [],
        ledger: ledger.data || [],
      });
      return true;
    }

    return false;
  }

  return { route };
}
