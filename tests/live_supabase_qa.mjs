import { readFile } from 'node:fs/promises';

const env = Object.fromEntries((await readFile('.env.local', 'utf8')).split(/\r?\n/)
  .filter((line) => line && !line.trimStart().startsWith('#') && line.includes('='))
  .map((line) => {
    const index = line.indexOf('=');
    return [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^["']|["']$/g, '')];
  }));

if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw new Error('Supabase settings are missing');

async function rpc(payload) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/create_reservation_v2`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

const basePayload = {
  p_customer_name: '同時受付テスト',
  p_customer_phone: '09000000000',
  p_customer_email: 'capacity-test@example.com',
  p_pickup_date: '2027-01-15',
  p_pickup_time: '11:00',
  p_payment_method: 'cash',
  p_notes: 'TEMIYA_AUTOMATED_CAPACITY_TEST',
  p_items: [{ product_id: 'aburi', quantity: 1 }],
  p_payment_verified: false
};

const capacityKeys = Array.from({ length: 21 }, (_, index) =>
  `c0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
);
const capacityResults = await Promise.all(capacityKeys.map((key, index) => rpc({
  ...basePayload,
  p_request_key: key,
  p_pickup_time: index % 2 === 0 ? '11:00' : '16:00'
})));

const capacitySuccess = capacityResults.filter((result) => result.ok);
const capacityRejected = capacityResults.filter((result) => !result.ok && result.data?.message === 'DAILY_LIMIT_REACHED');

const duplicateKey = 'd0000000-0000-4000-8000-000000000001';
const duplicatePayload = {
  ...basePayload,
  p_request_key: duplicateKey,
  p_customer_name: '二重送信テスト',
  p_pickup_date: '2027-01-16',
  p_pickup_time: '12:30',
  p_notes: 'TEMIYA_AUTOMATED_IDEMPOTENCY_TEST'
};
const duplicateResults = await Promise.all([rpc(duplicatePayload), rpc(duplicatePayload)]);
const duplicateIds = duplicateResults.filter((result) => result.ok).map((result) => result.data?.[0]?.reservation_id);

const invalidCases = [
  { name: 'invalid_time', expected: 'INVALID_PICKUP_TIME', payload: { ...basePayload, p_request_key: 'f0000000-0000-4000-8000-000000000001', p_pickup_date: '2027-01-20', p_pickup_time: '10:30' } },
  { name: 'deadline', expected: 'RESERVATION_DEADLINE_PASSED', payload: { ...basePayload, p_request_key: 'f0000000-0000-4000-8000-000000000002', p_pickup_date: '2026-09-30' } },
  { name: 'invalid_email', expected: 'INVALID_EMAIL', payload: { ...basePayload, p_request_key: 'f0000000-0000-4000-8000-000000000003', p_pickup_date: '2027-01-20', p_customer_email: 'invalid' } },
  { name: 'invalid_quantity', expected: 'INVALID_ITEM', payload: { ...basePayload, p_request_key: 'f0000000-0000-4000-8000-000000000004', p_pickup_date: '2027-01-20', p_items: [{ product_id: 'aburi', quantity: 0 }] } },
  { name: 'unverified_card', expected: 'PAYMENT_NOT_VERIFIED', payload: { ...basePayload, p_request_key: 'f0000000-0000-4000-8000-000000000005', p_pickup_date: '2027-01-20', p_payment_method: 'online_card' } }
];
const invalidResults = [];
for (const testCase of invalidCases) {
  const result = await rpc(testCase.payload);
  invalidResults.push({ name: testCase.name, passed: !result.ok && result.data?.message === testCase.expected });
}

const firstDeadline = capacitySuccess[0]?.data?.[0]?.cancel_deadline;
const summary = {
  capacity: {
    submitted: 21,
    succeeded: capacitySuccess.length,
    rejectedAtLimit: capacityRejected.length,
    passed: capacitySuccess.length === 20 && capacityRejected.length === 1
  },
  boundaryTimesAccepted: capacitySuccess.length === 20,
  cancellationDeadline: { actual: firstDeadline, expected: '2027-01-13', passed: firstDeadline === '2027-01-13' },
  idempotency: {
    responsesSucceeded: duplicateIds.length,
    uniqueReservationIds: new Set(duplicateIds).size,
    passed: duplicateIds.length === 2 && new Set(duplicateIds).size === 1
  },
  invalidInput: invalidResults,
  allPassed: capacitySuccess.length === 20
    && capacityRejected.length === 1
    && firstDeadline === '2027-01-13'
    && duplicateIds.length === 2
    && new Set(duplicateIds).size === 1
    && invalidResults.every((result) => result.passed)
};

console.log(JSON.stringify(summary));
if (!summary.allPassed) process.exitCode = 1;
