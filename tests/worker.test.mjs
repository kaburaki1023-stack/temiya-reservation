import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/worker.mjs';

const originalFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = originalFetch; });

test('static files are delegated to the asset binding', async () => {
  let delegated = false;
  const env = { ASSETS: { fetch: async () => { delegated = true; return new Response('home'); } } };
  const response = await worker.fetch(new Request('https://temiya.test/'), env);
  assert.equal(await response.text(), 'home');
  assert.equal(delegated, true);
});

test('availability is read through the server-side Supabase RPC', async () => {
  let outbound;
  globalThis.fetch = async (url, options) => {
    outbound = { url, options };
    return Response.json([{ confirmed_count: 3, capacity: 20, available: true }]);
  };
  const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only' };
  const response = await worker.fetch(new Request('https://temiya.test/api/availability?pickupDate=2026-10-10'), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { pickupDate: '2026-10-10', available: true, confirmedCount: 3, capacity: 20 });
  assert.match(outbound.url, /get_daily_availability$/);
  assert.equal(outbound.options.headers.apikey, 'server-only');
});

test('cash reservation is saved and email remains disabled', async () => {
  let calls = 0;
  let rpcPayload;
  globalThis.fetch = async (url, options) => {
    calls += 1;
    if (String(url).endsWith('/rpc/get_reservation_cancellation_token')) {
      return Response.json('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    }
    rpcPayload = JSON.parse(options.body);
    return Response.json([{ reservation_id: '11111111-1111-4111-8111-111111111111', reservation_number: 'TM-20261010-111111', total_amount: 5000, cancel_deadline: '2026-10-08' }]);
  };
  const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only' };
  const request = new Request('https://temiya.test/api/reservations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestKey: '11111111-1111-4111-8111-111111111111', customer: { name: 'テスト 太郎', phone: '090-0000-0000', email: 'test@example.com' }, pickupDate: '2026-10-10', pickupTime: '12:00', paymentMethod: 'cash', notes: '', items: [{ productId: 'sushi-30', quantity: 1 }] })
  });
  const response = await worker.fetch(request, env);
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.reservationNumber, 'TM-20261010-111111');
  assert.equal(body.confirmationEmailSent, false);
  assert.equal(body.cancellationToken, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(rpcPayload.p_payment_method, 'cash');
  assert.equal(rpcPayload.p_request_key, '11111111-1111-4111-8111-111111111111');
  assert.deepEqual(rpcPayload.p_items, [{ product_id: 'sushi-30', quantity: 1 }]);
  assert.equal(calls, 2, '予約作成とキャンセルトークン取得だけを行う');
});

test('online payment is rejected because cash is the only payment method', async () => {
  globalThis.fetch = async () => { throw new Error('must not be called'); };
  const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only' };
  const request = new Request('https://temiya.test/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentMethod: 'online_card' }) });
  assert.equal((await worker.fetch(request, env)).status, 400);
});

test('database errors do not leak server details', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'internal table detail' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only' };
  const response = await worker.fetch(new Request('https://temiya.test/api/availability?pickupDate=2026-10-10'), env);
  const body = await response.json();
  assert.equal(response.status, 500);
  assert.equal(body.message, '予約を保存できませんでした。時間をおいてお試しください。');
  assert.doesNotMatch(JSON.stringify(body), /internal table detail/);
});

test('admin notification contains reservation details and only targets the admin address', async () => {
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url).endsWith('/rpc/claim_admin_notification')) return Response.json(true);
    if (String(url).includes('/rest/v1/reservations?')) return Response.json([{
      id: '11111111-1111-4111-8111-111111111111', reservation_number: 'TM-20261010-111111',
      customer_name: '予約 花子', customer_phone: '090-1234-5678', pickup_date: '2026-10-10',
      pickup_time: '12:00:00', total_amount: 2600, payment_method: 'cash'
    }]);
    if (String(url).includes('/rest/v1/reservation_items?')) return Response.json([{
      product_name: '炙り押し寿司（8貫）', quantity: 2, unit_price: 1300, line_total: 2600
    }]);
    if (String(url) === 'https://api.resend.com/emails') return Response.json({ id: 'email-provider-id' });
    if (String(url).endsWith('/rpc/finish_admin_notification')) return Response.json(null);
    throw new Error(`unexpected request: ${url}`);
  };
  const env = {
    SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only',
    RESEND_API_KEY: 'resend-server-only', ADMIN_NOTIFICATION_EMAIL: 'admin@example.com'
  };
  const result = await (await import('../server/worker.mjs')).notifyAdmin(env, '11111111-1111-4111-8111-111111111111');
  assert.equal(result.sent, true);
  const resendRequest = requests.find((request) => request.url === 'https://api.resend.com/emails');
  const email = JSON.parse(resendRequest.options.body);
  assert.deepEqual(email.to, ['admin@example.com']);
  assert.match(email.text, /TM-20261010-111111/);
  assert.match(email.text, /炙り押し寿司（8貫）/);
  assert.match(email.text, /× 2/);
  assert.match(email.text, /2,600円/);
  assert.match(email.text, /2026-10-10 12:00/);
  assert.match(email.text, /受け取り時に現金払い/);
  assert.match(email.text, /予約 花子/);
  assert.match(email.text, /090-1234-5678/);
  assert.equal(resendRequest.options.headers['Idempotency-Key'], 'temiya-admin-notification-11111111-1111-4111-8111-111111111111');
});

test('already claimed reservation does not send a duplicate admin notification', async () => {
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    assert.match(String(url), /claim_admin_notification$/);
    return Response.json(false);
  };
  const env = {
    SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only',
    RESEND_API_KEY: 'resend-server-only', ADMIN_NOTIFICATION_EMAIL: 'admin@example.com'
  };
  const result = await (await import('../server/worker.mjs')).notifyAdmin(env, '11111111-1111-4111-8111-111111111111');
  assert.deepEqual(result, { sent: false, reason: 'ALREADY_CLAIMED' });
  assert.equal(calls, 1);
});

test('admin notification failure does not undo a saved reservation', async () => {
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.endsWith('/rpc/create_reservation_v2')) return Response.json([{
      reservation_id: '22222222-2222-4222-8222-222222222222', reservation_number: 'TM-20261011-222222',
      total_amount: 1300, cancel_deadline: '2026-10-09'
    }]);
    if (value.endsWith('/rpc/get_reservation_cancellation_token')) return Response.json('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    if (value.endsWith('/rpc/claim_admin_notification')) return Response.json(true);
    if (value.includes('/rest/v1/reservations?')) return Response.json([{
      id: '22222222-2222-4222-8222-222222222222', reservation_number: 'TM-20261011-222222',
      customer_name: '通知 失敗', customer_phone: '090-0000-0000', pickup_date: '2026-10-11',
      pickup_time: '12:00:00', total_amount: 1300, payment_method: 'cash'
    }]);
    if (value.includes('/rest/v1/reservation_items?')) return Response.json([{
      product_name: '炙り押し寿司（8貫）', quantity: 1, unit_price: 1300, line_total: 1300
    }]);
    if (value === 'https://api.resend.com/emails') return Response.json({ message: 'failed' }, { status: 500 });
    if (value.endsWith('/rpc/finish_admin_notification')) return Response.json(null);
    throw new Error(`unexpected request: ${url}`);
  };
  const env = {
    SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only',
    RESEND_API_KEY: 'resend-server-only', ADMIN_NOTIFICATION_EMAIL: 'admin@example.com'
  };
  const request = new Request('https://temiya.test/api/reservations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestKey: '22222222-2222-4222-8222-222222222222', customer: { name: '通知 失敗', phone: '090-0000-0000', email: 'test@example.com' }, pickupDate: '2026-10-11', pickupTime: '12:00', paymentMethod: 'cash', items: [{ productId: 'aburi', quantity: 1 }] })
  });
  const response = await worker.fetch(request, env);
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.reservationNumber, 'TM-20261011-222222');
  assert.equal(body.adminNotificationSent, false);
  assert.equal(body.confirmationEmailSent, false);
});

test('cancellation API updates the matching reservation through a server-side RPC', async () => {
  let payload;
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /\/rpc\/cancel_reservation$/);
    payload = JSON.parse(options.body);
    return Response.json([{ reservation_number: 'TM-20261010-111111', reservation_status: 'cancelled' }]);
  };
  const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only' };
  const response = await worker.fetch(new Request('https://temiya.test/api/cancellations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reservationId: '11111111-1111-4111-8111-111111111111',
      cancellationToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    })
  }), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reservationNumber: 'TM-20261010-111111', reservationStatus: 'cancelled' });
  assert.deepEqual(payload, {
    p_reservation_id: '11111111-1111-4111-8111-111111111111',
    p_cancellation_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  });
});

test('missing or malformed request key is rejected before database access', async () => {
  globalThis.fetch = async () => { throw new Error('must not be called'); };
  const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-only' };
  const request = new Request('https://temiya.test/api/reservations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentMethod: 'cash', requestKey: 'not-a-uuid' })
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'INVALID_REQUEST_KEY');
});
