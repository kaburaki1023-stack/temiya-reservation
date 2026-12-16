const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
};

const ERROR_MESSAGES = {
  CUSTOMER_REQUIRED: 'お客様情報を入力してください。',
  INPUT_TOO_LONG: '入力内容が長すぎます。',
  INVALID_EMAIL: 'メールアドレスの形式をご確認ください。',
  INVALID_PHONE: '電話番号の形式をご確認ください。',
  INVALID_PAYMENT_METHOD: 'お支払い方法が正しくありません。',
  PAYMENT_NOT_VERIFIED: 'オンライン決済は現在準備中です。',
  PICKUP_REQUIRED: '受取日時を選択してください。',
  INVALID_PICKUP_TIME: '受取時間は11:00〜16:00からお選びください。',
  ITEMS_REQUIRED: '商品を1点以上お選びください。',
  TOO_MANY_ITEMS: '商品数をご確認ください。',
  INVALID_ITEM: '商品の数量をご確認ください。',
  DUPLICATE_ITEM: '同じ商品が重複しています。',
  PRODUCT_NOT_AVAILABLE: '現在お選びいただけない商品が含まれています。',
  RESERVATION_DEADLINE_PASSED: 'この商品の予約期限を過ぎています。',
  DAILY_LIMIT_REACHED: 'この日は受付上限に達しています。別の日をお選びください。',
  RESERVATION_NOT_FOUND: '予約情報を確認できませんでした。',
  CANCELLATION_DEADLINE_PASSED: 'オンラインでのキャンセル受付期限を過ぎています。'
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function requireServerConfig(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    const error = new Error('SERVER_NOT_CONFIGURED');
    error.code = 'SERVER_NOT_CONFIGURED';
    throw error;
  }
}

async function supabaseRpc(env, functionName, payload) {
  requireServerConfig(env);
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${functionName}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      'Content-Type': 'application/json',
      'Accept-Encoding': 'identity'
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const databaseMessage = data?.message;
    const code = typeof databaseMessage === 'string' && Object.hasOwn(ERROR_MESSAGES, databaseMessage)
      ? databaseMessage
      : 'DATABASE_ERROR';
    const error = new Error(code);
    error.code = code;
    throw error;
  }
  return data;
}

async function supabaseGet(env, path) {
  requireServerConfig(env);
  const response = await fetch(`${env.SUPABASE_URL}${path}`, {
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      'Accept-Encoding': 'identity'
    }
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error('DATABASE_ERROR'), { code: 'DATABASE_ERROR' });
  return data;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function yen(amount) {
  return `${Number(amount).toLocaleString('ja-JP')}円`;
}

function paymentLabel(method) {
  return method === 'cash' ? '受け取り時に現金払い' : '未対応のお支払い方法';
}

async function finishAdminNotification(env, reservationId, providerId = null, error = null) {
  await supabaseRpc(env, 'finish_admin_notification', {
    p_reservation_id: reservationId,
    p_provider_id: providerId,
    p_error: error
  });
}

async function notifyAdmin(env, reservationId) {
  if (!env.RESEND_API_KEY || !env.ADMIN_NOTIFICATION_EMAIL) {
    return { sent: false, reason: 'NOT_CONFIGURED' };
  }

  const claimed = await supabaseRpc(env, 'claim_admin_notification', { p_reservation_id: reservationId });
  if (claimed !== true) return { sent: false, reason: 'ALREADY_CLAIMED' };

  try {
    const idFilter = encodeURIComponent(`eq.${reservationId}`);
    const reservationFields = 'id,reservation_number,customer_name,customer_phone,pickup_date,pickup_time,total_amount,payment_method';
    const reservations = await supabaseGet(env, `/rest/v1/reservations?id=${idFilter}&select=${reservationFields}&limit=1`);
    const items = await supabaseGet(env, `/rest/v1/reservation_items?reservation_id=${idFilter}&select=product_name,quantity,unit_price,line_total&order=product_id`);
    const reservation = reservations?.[0];
    if (!reservation || !items?.length) throw new Error('RESERVATION_DETAILS_NOT_FOUND');

    const pickupTime = String(reservation.pickup_time).slice(0, 5);
    const itemText = items.map((item) => `・${item.product_name} × ${item.quantity}　${yen(item.line_total)}`).join('\n');
    const itemHtml = items.map((item) => `<li>${escapeHtml(item.product_name)} × ${item.quantity}　${yen(item.line_total)}</li>`).join('');
    const subject = `【Temiya】新しい予約 ${reservation.reservation_number}`;
    const text = `Temiyaに新しい予約が入りました。\n\n予約番号：${reservation.reservation_number}\n受取日時：${reservation.pickup_date} ${pickupTime}\nお支払い：${paymentLabel(reservation.payment_method)}\nお客様名：${reservation.customer_name}\n電話番号：${reservation.customer_phone}\n\nご注文内容\n${itemText}\n\n合計金額：${yen(reservation.total_amount)}`;
    const html = `<!doctype html><html lang="ja"><body style="margin:0;background:#f4efe5;color:#24201d;font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue','Yu Gothic',sans-serif"><div style="max-width:600px;margin:0 auto;padding:40px 24px 56px"><p style="margin:0 0 28px;color:#9d3028;letter-spacing:.12em">Temiya</p><h1 style="margin:0 0 28px;font-family:'Yu Mincho','Hiragino Mincho ProN',serif;font-size:24px;font-weight:400">新しい予約が入りました</h1><div style="padding:24px;background:#fffaf1;border-top:1px solid #b8aa96;border-bottom:1px solid #b8aa96"><p><strong>予約番号</strong><br>${escapeHtml(reservation.reservation_number)}</p><p><strong>受取日時</strong><br>${escapeHtml(reservation.pickup_date)} ${pickupTime}</p><p><strong>お支払い</strong><br>${paymentLabel(reservation.payment_method)}</p><p><strong>お客様</strong><br>${escapeHtml(reservation.customer_name)}<br>${escapeHtml(reservation.customer_phone)}</p><p style="margin-bottom:8px"><strong>ご注文内容</strong></p><ul style="padding-left:1.2em;line-height:1.9">${itemHtml}</ul><p style="margin-bottom:0"><strong>合計金額</strong><br>${yen(reservation.total_amount)}</p></div></div></body></html>`;

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `temiya-admin-notification-${reservationId}`
      },
      body: JSON.stringify({
        from: 'Temiya <onboarding@resend.dev>',
        to: [env.ADMIN_NOTIFICATION_EMAIL],
        subject,
        text,
        html
      })
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.id) throw new Error('RESEND_SEND_FAILED');

    await finishAdminNotification(env, reservationId, result.id, null);
    return { sent: true };
  } catch (error) {
    await finishAdminNotification(env, reservationId, null, error?.message || 'ADMIN_NOTIFICATION_FAILED').catch(() => {});
    return { sent: false, reason: 'SEND_FAILED' };
  }
}

async function parseRequestJson(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 32_768) {
    const error = new Error('REQUEST_TOO_LARGE');
    error.code = 'REQUEST_TOO_LARGE';
    throw error;
  }
  try {
    return await request.json();
  } catch {
    const error = new Error('INVALID_JSON');
    error.code = 'INVALID_JSON';
    throw error;
  }
}

async function createReservation(request, env) {
  const body = await parseRequestJson(request);
  if (body.paymentMethod !== 'cash') {
    return json({ code: 'INVALID_PAYMENT_METHOD', message: 'お支払いは受け取り時の現金払いのみです。' }, 400);
  }
  if (!UUID_PATTERN.test(body.requestKey || '')) {
    return json({ code: 'INVALID_REQUEST_KEY', message: '予約情報を更新してから、もう一度お試しください。' }, 400);
  }

  const rows = await supabaseRpc(env, 'create_reservation_v2', {
    p_request_key: body.requestKey,
    p_customer_name: body.customer?.name,
    p_customer_phone: body.customer?.phone,
    p_customer_email: body.customer?.email,
    p_pickup_date: body.pickupDate,
    p_pickup_time: body.pickupTime,
    p_payment_method: body.paymentMethod,
    p_notes: body.notes || '',
    p_items: Array.isArray(body.items)
      ? body.items.map((item) => ({ product_id: item.productId, quantity: item.quantity }))
      : body.items,
    p_payment_verified: false
  });
  const reservation = rows?.[0];
  if (!reservation) throw Object.assign(new Error('DATABASE_ERROR'), { code: 'DATABASE_ERROR' });

  const cancellationToken = await supabaseRpc(env, 'get_reservation_cancellation_token', {
    p_reservation_id: reservation.reservation_id,
    p_request_key: body.requestKey
  });
  if (!UUID_PATTERN.test(cancellationToken || '')) {
    throw Object.assign(new Error('DATABASE_ERROR'), { code: 'DATABASE_ERROR' });
  }

  const adminNotification = await notifyAdmin(env, reservation.reservation_id).catch(() => ({ sent: false }));

  // 独自ドメイン取得までは、お客様向け確認メールを送信しません。
  return json({
    reservationId: reservation.reservation_id,
    reservationNumber: reservation.reservation_number,
    totalAmount: reservation.total_amount,
    cancelDeadline: reservation.cancel_deadline,
    cancellationToken,
    confirmationEmailSent: false,
    adminNotificationSent: adminNotification.sent === true
  }, 201);
}

async function cancelReservation(request, env) {
  const body = await parseRequestJson(request);
  if (!UUID_PATTERN.test(body.reservationId || '') || !UUID_PATTERN.test(body.cancellationToken || '')) {
    return json({ code: 'INVALID_CANCEL_REQUEST', message: '予約情報を確認できませんでした。' }, 400);
  }
  const rows = await supabaseRpc(env, 'cancel_reservation', {
    p_reservation_id: body.reservationId,
    p_cancellation_token: body.cancellationToken
  });
  const reservation = rows?.[0];
  if (!reservation) throw Object.assign(new Error('DATABASE_ERROR'), { code: 'DATABASE_ERROR' });
  return json({ reservationNumber: reservation.reservation_number, reservationStatus: reservation.reservation_status });
}

async function availability(request, env) {
  const pickupDate = new URL(request.url).searchParams.get('pickupDate');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate || '')) {
    return json({ code: 'INVALID_DATE', message: '受取日が正しくありません。' }, 400);
  }
  const rows = await supabaseRpc(env, 'get_daily_availability', { p_pickup_date: pickupDate });
  const day = rows?.[0];
  if (!day) throw Object.assign(new Error('DATABASE_ERROR'), { code: 'DATABASE_ERROR' });
  return json({ pickupDate, available: day.available, confirmedCount: day.confirmed_count, capacity: day.capacity });
}

function errorResponse(error) {
  const code = error?.code || 'SERVER_ERROR';
  const status = code === 'DAILY_LIMIT_REACHED' ? 409
    : code === 'RESERVATION_DEADLINE_PASSED' || code === 'INVALID_ITEM' || code === 'CANCELLATION_DEADLINE_PASSED' ? 422
      : code === 'INVALID_JSON' || code === 'REQUEST_TOO_LARGE' ? 400 : 500;
  const message = ERROR_MESSAGES[code]
    || (code === 'INVALID_JSON' ? '送信内容が正しくありません。' : null)
    || (code === 'REQUEST_TOO_LARGE' ? '送信内容が大きすぎます。' : null)
    || '予約を保存できませんでした。時間をおいてお試しください。';
  return json({ code, message }, status);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/reservations') {
        if (request.method !== 'POST') return json({ code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' }, 405);
        return await createReservation(request, env);
      }
      if (url.pathname === '/api/availability') {
        if (request.method !== 'GET') return json({ code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' }, 405);
        return await availability(request, env);
      }
      if (url.pathname === '/api/cancellations') {
        if (request.method !== 'POST') return json({ code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' }, 405);
        return await cancelReservation(request, env);
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      return errorResponse(error);
    }
  }
};

export { availability, cancelReservation, createReservation, errorResponse, notifyAdmin, supabaseGet, supabaseRpc };
