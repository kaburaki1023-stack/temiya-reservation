(function () {
  const apiBase = document.querySelector('meta[name="temiya-reservation-api"]')?.content?.replace(/\/$/, '') || '';

  async function saveReservation(payload) {
    if (!apiBase) return { mode: 'prototype' };

    const response = await fetch(`${apiBase}/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.message || '予約を保存できませんでした。');
      error.code = body.code || 'RESERVATION_SAVE_FAILED';
      throw error;
    }
    return { mode: 'live', ...body };
  }

  async function getAvailability(pickupDate) {
    if (!apiBase) return { mode: 'prototype', availability: 'unknown' };
    const response = await fetch(`${apiBase}/availability?pickupDate=${encodeURIComponent(pickupDate)}`, {
      credentials: 'same-origin'
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || '受付状況を確認できませんでした。');
    return { mode: 'live', ...body };
  }

  async function cancelReservation(reservationId, cancellationToken) {
    if (!apiBase) throw new Error('キャンセル機能は現在利用できません。');
    const response = await fetch(`${apiBase}/cancellations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ reservationId, cancellationToken })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.message || '予約をキャンセルできませんでした。');
      error.code = body.code || 'RESERVATION_CANCEL_FAILED';
      throw error;
    }
    return { mode: 'live', ...body };
  }

  window.TemiyaReservationApi = Object.freeze({ saveReservation, getAvailability, cancelReservation, isConfigured: Boolean(apiBase) });
})();
