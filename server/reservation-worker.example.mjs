const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

async function supabaseRpc(env, functionName, payload) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw new Error('SERVER_NOT_CONFIGURED');
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${functionName}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.message || 'DATABASE_ERROR');
    error.code = data?.message || 'DATABASE_ERROR';
    throw error;
  }
  return data;
}

async function createReservation(request, env) {
  const body = await request.json();
  if (body.paymentMethod === 'online_card') {
    return json({ code: 'STRIPE_NOT_CONNECTED', message: 'オンライン決済は現在準備中です。' }, 501);
  }
  const rows = await supabaseRpc(env, 'create_reservation', {
    p_customer_name: body.customer?.name,
    p_customer_phone: body.customer?.phone,
    p_customer_email: body.customer?.email,
    p_pickup_date: body.pickupDate,
    p_pickup_time: body.pickupTime,
    p_payment_method: body.paymentMethod,
    p_notes: body.notes || '',
    p_items: Array.isArray(body.items) ? body.items.map(item => ({ product_id: item.productId, quantity: item.quantity })) : body.items,
    p_payment_verified: false
  });
  const reservation = rows?.[0];
  return json({
    reservationId: reservation.reservation_id,
    reservationNumber: reservation.reservation_number,
    totalAmount: reservation.total_amount,
    cancelDeadline: reservation.cancel_deadline
  }, 201);
}

async function availability(request, env) {
  const pickupDate = new URL(request.url).searchParams.get('pickupDate');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate || '')) return json({ code: 'INVALID_DATE', message: '受取日が正しくありません。' }, 400);
  const rows = await supabaseRpc(env, 'get_daily_availability', { p_pickup_date: pickupDate });
  const day = rows?.[0];
  return json({ pickupDate, available: day.available, confirmedCount: day.confirmed_count, capacity: day.capacity });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method === 'POST' && url.pathname === '/api/reservations') return await createReservation(request, env);
      if (request.method === 'GET' && url.pathname === '/api/availability') return await availability(request, env);
      return json({ message: 'Not found' }, 404);
    } catch (error) {
      const status = error.code === 'DAILY_LIMIT_REACHED' ? 409 : error.code === 'RESERVATION_DEADLINE_PASSED' ? 422 : 500;
      return json({ code: error.code || 'SERVER_ERROR', message: error.message || '予約処理でエラーが発生しました。' }, status);
    }
  }
};
